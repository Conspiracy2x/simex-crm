import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const source = (file) => readFile(new URL(file, import.meta.url), "utf8");
const id = (n) => `aa000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const org = id(1),
  other = id(2),
  office = id(3);
const [employee, late, outside, manager, admin, peer, outsider, manual] = Array.from(
  { length: 8 },
  (_, i) => id(i + 10),
);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const act = async (user) => {
  await db.exec("RESET ROLE; SET ROLE authenticated");
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
};
const owner = () => db.exec("RESET ROLE");
const day = "2026-12-30";
const sample = async (user, time, inside, accuracy = 10, d = day) =>
  (
    await one("SELECT private.crm_office_process($1,$2,$3,$4,$5,$6,$6) AS v", [
      org,
      user,
      inside ? 100 : -100,
      100,
      accuracy,
      `${d}T${time}+06:00`,
    ])
  ).v;
const session = (user, d = day) =>
  one("SELECT * FROM attendance_sessions WHERE user_id=$1 AND attendance_date=$2", [user, d]);
try {
  await db.exec(await source("./communications-workspace-foundation.sql"));
  // PGlite lacks PostGIS: deterministic geometry doubles exercise the migration state machine,
  // not spatial accuracy; real PostGIS and physical GPS remain release acceptance checks.
  await db.exec(`
    CREATE SCHEMA extensions;
    CREATE DOMAIN extensions.geometry AS jsonb;
    CREATE DOMAIN extensions.geography AS jsonb;
    CREATE FUNCTION extensions.ST_MakePoint(float8,float8) RETURNS extensions.geometry LANGUAGE sql AS $$ SELECT jsonb_build_array($1,$2)::extensions.geometry $$;
    CREATE FUNCTION extensions.ST_SetSRID(extensions.geometry,int) RETURNS extensions.geometry LANGUAGE sql AS $$ SELECT $1 $$;
    CREATE FUNCTION extensions.ST_Boundary(extensions.geometry) RETURNS extensions.geometry LANGUAGE sql AS $$ SELECT $1 $$;
    CREATE FUNCTION extensions.ST_Distance(extensions.geography,extensions.geography) RETURNS float8 LANGUAGE sql AS $$ SELECT abs(($2->>1)::float8) $$;
    CREATE FUNCTION extensions.ST_Covers(extensions.geometry,extensions.geometry) RETURNS boolean LANGUAGE sql AS $$ SELECT ($2->>1)::float8>0 $$;
    ALTER TABLE profiles ADD COLUMN primary_team_id uuid, ADD COLUMN location_sharing boolean DEFAULT true, ADD COLUMN retired_at timestamptz;
    ALTER TABLE audit_logs ADD COLUMN old_values jsonb, ADD COLUMN created_at timestamptz DEFAULT now();
    CREATE OR REPLACE FUNCTION private.write_audit(uuid,text,text,uuid,jsonb,jsonb) RETURNS void LANGUAGE sql AS $$ INSERT INTO public.audit_logs(organization_id,actor_id,action,entity_type,entity_id,old_values,new_values) VALUES($1,auth.uid(),$2,$3,$4,$5,$6) $$;
    CREATE FUNCTION private.require_active() RETURNS uuid LANGUAGE plpgsql AS $$ BEGIN IF private.current_org() IS NULL THEN RAISE EXCEPTION 'Active member required'; END IF; RETURN private.current_org(); END $$;
    CREATE FUNCTION private.manages_team(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE teams(id uuid PRIMARY KEY);
    CREATE TABLE territories(id uuid PRIMARY KEY,organization_id uuid,status text,boundary extensions.geometry,updated_at timestamptz DEFAULT now());
    ALTER TABLE territories ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON territories TO authenticated;
    CREATE TABLE crm_latest_locations(user_id uuid,organization_id uuid,latitude float8,longitude float8,accuracy_m float8,recorded_at timestamptz);
    CREATE TABLE fixture_location_calls(n int DEFAULT 1);
    CREATE FUNCTION public.crm_record_location(_lat float8,_lng float8,_accuracy float8,_observed timestamptz) RETURNS text LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.fixture_location_calls DEFAULT VALUES; RETURN 'recorded'; END $$;
    CREATE FUNCTION public.record_attendance(_action text,_latitude float8 DEFAULT NULL,_longitude float8 DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
    INSERT INTO organizations VALUES ('${org}'),('${other}');
    INSERT INTO profiles(id,organization_id,status,full_name) VALUES ${[employee, late, outside, manager, admin, peer, outsider, manual].map((u) => `('${u}','${u === outsider ? other : org}','active','Member ${u.slice(-2)}')`).join(",")};
    INSERT INTO user_roles VALUES ${[employee, late, outside, manager, admin, peer, outsider, manual].map((u) => `('${u === outsider ? other : org}','${u}','${u === manager ? "manager" : u === admin || u === outsider ? "developer" : "employee"}')`).join(",")};
    INSERT INTO territories VALUES ('${office}','${org}','active','[]',now());
  `);
  const legacy = await source(
    "../../supabase/migrations/20261130051435_02697483-f0f4-4e08-b7d2-7bc37974b39e.sql",
  );
  await db.exec(
    legacy.slice(
      legacy.indexOf("CREATE TABLE public.attendance_sessions"),
      legacy.indexOf("CREATE FUNCTION public.record_attendance"),
    ),
  );
  const tracking = await source(
    "../../supabase/migrations/20261222101350_crm_customer_workflows.sql",
  );
  await db.exec(
    tracking.slice(
      tracking.indexOf("CREATE TABLE public.crm_tracking_settings"),
      tracking.indexOf("CREATE FUNCTION public.crm_set_tracking_settings"),
    ),
  );
  const hierarchy = await source(
    "../../supabase/migrations/20261228054438_map_workspace_pipeline.sql",
  );
  await db.exec(
    hierarchy.slice(0, hierarchy.indexOf("CREATE FUNCTION public.crm_set_reporting_manager")),
  );
  await db.exec(
    `INSERT INTO crm_reporting_managers VALUES ('${employee}','${org}','${manager}'); INSERT INTO attendance_sessions(organization_id,user_id,checked_in_at,checked_out_at) VALUES ('${org}','${employee}','2026-12-01 09:00+06','2026-12-01 18:00+06');`,
  );
  await db.exec(await source("../../supabase/migrations/20261230162000_office_attendance.sql"));
  await act(admin);
  const config = {
    territory_id: office,
    enabled: true,
    working_days: [0, 1, 2, 3, 4, 5, 6],
    starts_at: "09:00",
    ends_at: "18:00",
    early_minutes: 30,
    late_minutes: 60,
    entry_seconds: 60,
    exit_seconds: 60,
    holidays: ["2026-12-31"],
  };
  await db.query("SELECT crm_save_office_attendance_settings($1)", [config]);
  await owner();
  assert.equal((await session(employee, "2026-12-01")).check_in_source, "legacy");
  assert.equal(await sample(employee, "08:45:00", true), "none");
  assert.equal(await sample(employee, "08:46:00", true), "checked_in");
  assert.equal(await sample(employee, "08:46:00", true), "duplicate");
  assert.equal((await session(employee)).classification, "present");
  await sample(employee, "11:00:00", false);
  await sample(employee, "11:01:00", false);
  assert.equal((await session(employee)).checked_out_at, null);
  await sample(employee, "13:00:00", true);
  await sample(employee, "13:01:00", true);
  await sample(employee, "17:58:00", true);
  await sample(employee, "17:59:00", true);
  await sample(employee, "18:00:00", false);
  assert.equal(await sample(employee, "18:01:00", false), "checked_out");
  assert.ok((await session(employee)).checked_out_at);
  await sample(late, "10:00:00", true);
  assert.equal(await sample(late, "10:00:30", true, 90), "uncertain");
  await sample(late, "10:01:00", true);
  assert.equal(await sample(late, "10:01:30", true), "none");
  assert.equal(await sample(late, "10:02:00", true), "checked_in");
  assert.equal((await session(late)).classification, "late");
  await sample(outside, "09:00:00", true);
  await sample(outside, "09:01:00", true);
  await sample(outside, "17:57:00", true);
  await sample(outside, "17:58:00", true);
  await sample(outside, "17:59:00", false);
  await sample(outside, "18:00:00", false);
  await sample(outside, "18:01:00", false);
  assert.equal((await session(outside)).checked_out_at, null);
  assert.equal(await sample(outside, "19:01:00", false), "none");
  assert.equal(await sample(employee, "09:00:00", true, 10, "2026-12-31"), "none");
  await sample(outside, "09:00:00", true, 10, "2027-01-01");
  assert.equal(await sample(outside, "09:01:00", true, 10, "2027-01-01"), "checked_in");
  assert.equal((await session(outside)).checked_out_at, null);
  const employeeSession = await session(employee);
  await act(manager);
  const overview = (await one("SELECT crm_attendance_overview($1) AS v", [day])).v;
  assert.deepEqual(overview.rows.map((r) => r.user_id).sort(), [employee, manager].sort());
  await assert.rejects(
    db.query("SELECT crm_correct_attendance($1,$2,NULL,$3,NULL,'present','test')", [
      peer,
      day,
      day + "T09:00:00+06:00",
    ]),
  );
  // Use a historical record so the correction cannot depend on the execution clock.
  const historical = (
    await one(
      "SELECT id FROM attendance_sessions WHERE user_id=$1 AND attendance_date='2026-12-01'",
      [employee],
    )
  ).id;
  await one(
    "SELECT crm_correct_attendance($1,'2026-12-01',$2,'2026-12-01 09:05+06','2026-12-01 18:00+06','present','Verified arrival')",
    [employee, historical],
  );
  const correction = (await one("SELECT crm_attendance_corrections($1) AS v", [historical])).v;
  assert.equal(correction.length, 1);
  assert.equal(correction[0].after.reason, "Verified arrival");
  assert.ok(correction[0].before.check_in);
  await assert.rejects(
    db.query("SELECT crm_manual_attendance('out',$1,$2,'Customer visit')", [
      id(110),
      employeeSession.id,
    ]),
  );

  assert.deepEqual(
    (await db.query("SELECT DISTINCT user_id FROM attendance_sessions")).rows.map((x) => x.user_id),
    [employee],
  );
  await assert.rejects(db.query("SELECT crm_save_office_attendance_settings($1)", [config]));
  await assert.rejects(
    db.query("SELECT private.crm_office_process($1,$2,100,100,10,now(),now())", [org, peer]),
  );
  await act(manual);
  await assert.rejects(db.query("SELECT crm_manual_attendance('in',$1)", [id(99)]), /reason/);
  const m = (
    await one("SELECT crm_manual_attendance('in',$1,NULL,'GPS unavailable') AS v", [id(99)])
  ).v;
  assert.equal(
    (await one("SELECT crm_manual_attendance('in',$1,NULL,'GPS unavailable') AS v", [id(99)])).v,
    m,
  );
  await assert.rejects(
    db.query("SELECT crm_manual_attendance('out',$1,$2,'Other','test')", [
      id(100),
      (await one("SELECT $1::uuid AS v", [id(103)])).v,
    ]),
  );
  await one("SELECT crm_manual_attendance('out',$1,$2,'Customer visit')", [id(101), m]);
  await assert.rejects(
    db.query("SELECT crm_correct_attendance($1,current_date,$2,now(),NULL,'present','test')", [
      manual,
      m,
    ]),
  );
  await assert.rejects(db.query("SELECT * FROM private.crm_office_presence"));
  await act(outsider);
  assert.equal((await db.query("SELECT * FROM attendance_sessions")).rows.length, 0);
  await owner();
  await db.exec(
    `UPDATE crm_reporting_managers SET manager_id=NULL WHERE employee_id='${employee}'`,
  );
  await act(manager);
  assert.equal((await db.query("SELECT * FROM attendance_sessions")).rows.length, 0);
  await owner();
  await db.exec(`UPDATE profiles SET status='inactive' WHERE id='${peer}'`);
  await act(peer);
  await assert.rejects(
    db.query("SELECT crm_manual_attendance('in',$1,NULL,'GPS unavailable')", [id(111)]),
  );
  await owner();
  await db.exec(`UPDATE profiles SET location_sharing=false WHERE id='${late}'`);
  assert.equal(
    (
      await one("SELECT count(*)::int AS n FROM private.crm_office_presence WHERE user_id=$1", [
        late,
      ])
    ).n,
    0,
  );
  console.log(
    "Office attendance fixture passed: legacy history, dwell, early/late, temporary departures, checkout, outside at closing, holiday, rollover, manual idempotency, hierarchy isolation, consent revocation (geometry doubles).",
  );
} finally {
  await db.close();
}
