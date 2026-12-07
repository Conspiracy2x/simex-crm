import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const org = "ea000000-0000-4000-8000-000000000001";
const otherOrg = "ea000000-0000-4000-8000-000000000002";
const developer = "eb000000-0000-4000-8000-000000000001";
const owner = "eb000000-0000-4000-8000-000000000002";
const viewer = "eb000000-0000-4000-8000-000000000003";
const outsider = "eb000000-0000-4000-8000-000000000004";
const manager = "eb000000-0000-4000-8000-000000000005";
const team = "ed000000-0000-4000-8000-000000000001";
const id = (n) => `ec000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = async (n) =>
  (
    await db.query(
      "SELECT locked_in_value, locked_in_at, lock_in_method, updated_at::text FROM leads WHERE id=$1",
      [id(n)],
    )
  ).rows[0];
const getSummary = async (clause = "", params = []) =>
  (await db.query(`SELECT secured_projects(${clause}) AS result`, params)).rows[0].result;
const actor = async (user, role = "authenticated") => {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [user]);
};
const action = async (n, kind, expected, value = null, reason = null) =>
  db.query("SELECT change_lead_lock_in($1,$2,$3,$4,$5)", [id(n), kind, expected, value, reason]);
const setProgress = async (n, p) => db.query("SELECT set_lead_progress($1,$2)", [id(n), p]);
const baseline = new URL("./communications-workspace-foundation.sql", import.meta.url);
const migration = new URL(
  "../../supabase/migrations/20261206092157_project_lock_in.sql",
  import.meta.url,
);
try {
  await db.exec(await readFile(baseline, "utf8"));
  await db.exec(`
    ALTER FUNCTION private.current_org() SET search_path = public;
    ALTER FUNCTION private.my_role() SET search_path = public;
    ALTER FUNCTION private.write_audit(uuid,text,text,uuid,jsonb,jsonb) SET search_path = public;
    ALTER TABLE leads ADD COLUMN progress int NOT NULL DEFAULT 0, ADD COLUMN estimated_value numeric(16,2)
      CHECK (estimated_value >= 0), ADD COLUMN name text NOT NULL DEFAULT 'Project',
      ADD COLUMN territory_id uuid, ADD COLUMN latitude double precision, ADD COLUMN longitude double precision;
    CREATE TYPE activity_type AS ENUM ('note');
    CREATE TABLE lead_activities (organization_id uuid, lead_id uuid, user_id uuid, type activity_type, description text, metadata jsonb);
    CREATE TABLE lead_collaborators (organization_id uuid, lead_id uuid, user_id uuid, role text);
    CREATE TABLE team_memberships (organization_id uuid, team_id uuid, user_id uuid, role text);
    CREATE FUNCTION private.lead_access(_lead uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
      SELECT CASE WHEN private.is_org_admin() THEN 'admin'
        WHEN EXISTS (SELECT 1 FROM team_memberships tm WHERE tm.team_id = l.team_id AND tm.user_id = auth.uid() AND tm.role = 'manager') THEN 'manager'
        WHEN l.owner_id = auth.uid() THEN 'owner'
        ELSE (SELECT c.role FROM lead_collaborators c WHERE c.lead_id = l.id AND c.user_id = auth.uid() LIMIT 1) END
      FROM leads l WHERE l.id = _lead AND l.deleted_at IS NULL AND l.organization_id = private.current_org();
    $$;
    CREATE OR REPLACE FUNCTION private.can_view_lead(_lead uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
      'SELECT private.lead_access($1) IS NOT NULL';
    CREATE OR REPLACE FUNCTION private.can_edit_lead(uuid) RETURNS boolean LANGUAGE sql AS
      'SELECT coalesce(private.lead_access($1) IN (''admin'', ''manager'', ''owner'', ''editor''), false)';
    ALTER TABLE leads ENABLE ROW LEVEL SECURITY;
    ALTER TABLE lead_collaborators ENABLE ROW LEVEL SECURITY;
    ALTER TABLE lead_activities ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, UPDATE, INSERT ON leads TO authenticated;
    GRANT SELECT ON lead_collaborators, lead_activities TO authenticated;
    GRANT INSERT ON lead_activities TO authenticated;
    CREATE POLICY fixture_lead_read ON leads FOR SELECT TO authenticated USING (private.can_view_lead(id));
    CREATE POLICY fixture_lead_update ON leads FOR UPDATE TO authenticated USING (private.can_edit_lead(id))
      WITH CHECK (organization_id = private.current_org());
    CREATE POLICY fixture_activity_insert ON lead_activities FOR INSERT TO authenticated WITH CHECK (type = 'note');
    CREATE POLICY fixture_collab_read ON lead_collaborators FOR SELECT TO authenticated USING (private.can_view_lead(lead_id));
    CREATE TRIGGER leads_before_write BEFORE UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();
    CREATE FUNCTION set_lead_progress(_id uuid, _value int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
    BEGIN
      IF NOT private.can_edit_lead(_id) THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE = '42501'; END IF;
      UPDATE leads SET progress = _value WHERE id = _id AND organization_id = private.current_org();
    END $$;
    CREATE FUNCTION fixture_set_lost(_lead uuid) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
      UPDATE leads SET status = 'lost' WHERE id = _lead
    $$;
    INSERT INTO organizations VALUES ('${org}'), ('${otherOrg}');
    INSERT INTO profiles(id,organization_id,status) VALUES
      ('${developer}','${org}','active'), ('${owner}','${org}','active'), ('${viewer}','${org}','active'),
      ('${manager}','${org}','active'), ('${outsider}','${otherOrg}','active');
    INSERT INTO user_roles VALUES ('${org}','${developer}','developer'), ('${otherOrg}','${outsider}','developer');
    INSERT INTO team_memberships VALUES ('${org}','${team}','${manager}','manager');
    INSERT INTO leads(id,organization_id,owner_id,team_id,progress,estimated_value,company_name,latitude,longitude)
    VALUES
      ('${id(1)}','${org}','${owner}','${team}',65,120.10,'Alpha',23,90),
      ('${id(2)}','${org}','${owner}','${team}',90,0.20,'Beta',null,null),
      ('${id(3)}','${org}','${owner}',null,100,null,'Gamma',null,null),
      ('${id(4)}','${org}','${owner}','${team}',100,99999999999999.99,'Historical',null,null),
      ('${id(5)}','${org}','${owner}',null,0,0,'Zero',null,null),
      ('${id(6)}','${org}','${owner}',null,0,'NaN','Invalid',null,null),
      ('${id(7)}','${otherOrg}','${outsider}',null,0,900,'Other org',null,null);
    INSERT INTO lead_collaborators VALUES ('${org}','${id(1)}','${viewer}','viewer'),
      ('${org}','${id(1)}','${owner}','editor');
  `);
  await db.exec(await readFile(migration, "utf8"));
  await db.exec(
    await readFile(
      new URL(
        "../../supabase/migrations/20261207092712_active_project_lock_state.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );

  await actor(developer);
  assert.equal((await getSummary()).count, 0);
  assert.equal((await getSummary("_eligible => true")).count, 1);

  await actor(owner);
  assert.equal((await getSummary("_eligible => true")).count, 0);
  const manual = await row(1);
  await Promise.all([action(1, "lock", manual.updated_at), action(1, "lock", manual.updated_at)]);
  assert.equal((await row(1)).locked_in_value, "120.10");
  assert.equal((await row(1)).lock_in_method, "manual");
  assert.equal(
    (await db.query("SELECT progress FROM leads WHERE id=$1", [id(1)])).rows[0].progress,
    65,
  );
  await assert.rejects(action(1, "unlock", (await row(1)).updated_at, null, "Not authorized"), {
    code: "42501",
  });
  await assert.rejects(action(1, "revise", (await row(1)).updated_at, "300", "Not authorized"), {
    code: "42501",
  });
  await assert.rejects(db.query("SELECT fixture_set_lost($1)", [id(1)]), { code: "42501" });
  await assert.rejects(db.query("UPDATE leads SET locked_in_value=1 WHERE id=$1", [id(1)]), {
    code: "42501",
  });
  await assert.rejects(db.query("INSERT INTO lead_activities (type) VALUES ('project_lock_in')"), {
    code: "42501",
  });
  await setProgress(2, 100);
  await setProgress(2, 100);
  assert.equal((await row(2)).lock_in_method, "automatic");
  await setProgress(2, 70);
  assert.equal((await row(2)).locked_in_value, "0.20");
  await db.query("UPDATE leads SET estimated_value=1.04 WHERE id=$1", [id(3)]);
  assert.equal((await row(3)).locked_in_value, "1.04");
  await db.query("UPDATE leads SET estimated_value=4 WHERE id=$1", [id(3)]);
  assert.equal((await row(3)).locked_in_value, "1.04");
  await setProgress(4, 100);
  assert.equal((await row(4)).locked_in_value, null);
  await setProgress(5, 100);
  await setProgress(6, 100);
  assert.equal((await row(5)).locked_in_value, null);
  assert.equal((await row(6)).locked_in_value, null);
  await assert.rejects(db.query("UPDATE leads SET estimated_value=-1 WHERE id=$1", [id(5)]), {
    code: "23514",
  });
  await assert.rejects(action(5, "lock", (await row(5)).updated_at));
  await assert.rejects(action(6, "lock", (await row(6)).updated_at));
  const owned = await getSummary("_employee => $1, _include_rows => true", [owner]);
  assert.equal(owned.total, "121.34");
  assert.equal(owned.count, 3);
  assert.equal(owned.rows[1].amount, "1.04");
  assert.equal(owned.rows[1].latitude, null);
  assert.equal((await getSummary("_search => $1, _team => $2", ["alpha", team])).total, "120.10");
  assert.equal(
    (await getSummary("_from => '1900-01-01'::date, _to => '1900-01-03'::date")).count,
    0,
  );

  await actor(viewer);
  assert.equal((await getSummary()).count, 1);
  assert.equal((await getSummary()).total, "120.10");
  await assert.rejects(action(1, "lock", manual.updated_at), { code: "42501" });
  await actor(outsider);
  assert.equal((await getSummary()).count, 0);
  await assert.rejects(action(1, "revise", manual.updated_at, "700", "Cross-org"), {
    code: "42501",
  });
  await actor("", "anon");
  await assert.rejects(getSummary(), { code: "42501" });

  await actor(manager);
  assert.equal((await getSummary("_eligible => true")).count, 1);
  await action(4, "lock", (await row(4)).updated_at);
  assert.equal((await getSummary()).total, "100000000000120.29");
  await assert.rejects(action(1, "unlock", (await row(1)).updated_at, null, " "));
  await assert.rejects(action(1, "revise", (await row(1)).updated_at, "20.123", "Precision"));
  await action(1, "revise", (await row(1)).updated_at, "130.20", "Signed amendment");
  await setProgress(1, 100);
  const lockedTotal = await getSummary();
  await action(1, "unlock", (await row(1)).updated_at, null, "Cancelled");
  const unlockedTotal = await getSummary("_include_rows => true");
  assert.equal(unlockedTotal.count, lockedTotal.count - 1);
  assert.equal(unlockedTotal.total, "100000000000000.19");
  assert(!unlockedTotal.rows.some((lead) => lead.id === id(1)));
  await actor(manager);
  await setProgress(1, 100);
  await db.query("UPDATE leads SET company_name='Alpha renamed' WHERE id=$1", [id(1)]);
  assert.equal((await row(1)).locked_in_value, null);
  assert.equal((await getSummary("_eligible => true")).count, 0);
  await action(1, "lock", (await row(1)).updated_at);
  await action(1, "unlock", (await row(1)).updated_at, null, "Review");
  await setProgress(1, 99);
  await setProgress(1, 100);
  await db.query("UPDATE leads SET estimated_value=150.50 WHERE id=$1", [id(1)]);
  assert.equal((await row(1)).locked_in_value, null);
  assert.equal((await getSummary()).count, unlockedTotal.count);
  const beforeRelock = (await row(1)).updated_at;
  await Promise.all([action(1, "lock", beforeRelock), action(1, "lock", beforeRelock)]);
  assert.equal((await row(1)).locked_in_value, "150.50");
  assert.equal((await row(1)).lock_in_method, "manual");
  assert.equal((await getSummary()).count, lockedTotal.count);
  assert.equal((await getSummary()).total, "100000000000150.69");

  await db.exec("RESET ROLE");
  await db.query("UPDATE leads SET status='lost' WHERE id=$1", [id(1)]);
  await db.query("UPDATE leads SET deleted_at=now() WHERE id=$1", [id(4)]);
  assert.equal((await row(1)).locked_in_value, null);
  assert.equal((await row(4)).locked_in_value, null);
  const audit = (
    await db.query("SELECT action,new_values FROM audit_logs WHERE entity_id=$1 ORDER BY ctid", [
      id(1),
    ])
  ).rows;
  assert.deepEqual(
    audit.map((a) => a.action),
    [
      "lead.project_locked",
      "lead.project_revised",
      "lead.project_unlocked",
      "lead.project_relocked",
      "lead.project_unlocked",
      "lead.project_relocked",
      "lead.project_unlocked",
    ],
  );
  assert.equal(audit.at(-1).new_values.reason, "Lead marked Lost");

  await db.exec(`
    INSERT INTO leads (id, organization_id, locked_in_value, locked_in_at, lock_in_method)
    SELECT ('ef000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, '${org}',
      0.01, now(), 'manual'
    FROM generate_series(1, 1200) n
  `);
  await actor(developer);
  const large = await getSummary("_include_rows => true, _page => 45");
  assert.equal(large.count, 1202);
  assert.equal(large.rows.length, 25);
  assert.equal(large.total, "13.24");

  console.log(
    "Secured projects fixture: atomic transitions, exact totals, tenant/RLS access, historical review, audit, and lifecycle",
  );
} finally {
  await db.close();
}
