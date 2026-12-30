import assert from "node:assert/strict";
export async function verifyLifecycle({
  db,
  sql,
  call,
  actor,
  one,
  dev,
  employee,
  manager,
  org,
  outside,
  team,
  id,
}) {
  const old = await sql(
    "../../supabase/migrations/20261124114801_4b7d65ff-930f-4871-aac0-381d9a7dc8a9.sql",
  );
  const start = old.indexOf("CREATE FUNCTION public.set_member_status");
  await db.exec(`RESET ROLE;
CREATE TABLE auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
CREATE TABLE public.comm_attachments(organization_id uuid,source_asset_id uuid,saved_asset_id uuid,bucket text,storage_path text);
INSERT INTO auth.users SELECT id FROM profiles;
CREATE TYPE public.account_status AS ENUM('active','suspended','deactivated');
CREATE TYPE public.app_role AS ENUM('employee','admin','manager','developer');
ALTER TABLE profiles ADD CONSTRAINT profiles_id_fkey FOREIGN KEY(id) REFERENCES auth.users ON DELETE CASCADE,
ADD COLUMN email text, ADD COLUMN avatar_path text,ADD COLUMN avatar_url text,ADD COLUMN phone text,ADD COLUMN gender text,ADD COLUMN job_title text,ADD COLUMN rejection_reason text,ADD COLUMN last_active_at timestamptz,ADD COLUMN approved_at timestamptz,ADD COLUMN approved_by uuid,ADD COLUMN email_verified_at timestamptz,ADD COLUMN onboarding_completed_at timestamptz;
ALTER TABLE user_roles ADD FOREIGN KEY(user_id) REFERENCES auth.users ON DELETE CASCADE;
ALTER TABLE leads ADD COLUMN assigned_at timestamptz, ADD COLUMN assigned_by uuid, ADD COLUMN deleted_by uuid;
ALTER TABLE storage.objects ADD COLUMN owner_id text;
CREATE TABLE public.personal_notes(user_id uuid);
CREATE TABLE public.territories(organization_id uuid,assigned_to uuid);
CREATE TABLE public.lead_assignments(lead_id uuid,previous_owner_id uuid,new_owner_id uuid);
CREATE TABLE public.comm_conversations(lead_id uuid);
CREATE OR REPLACE FUNCTION private.is_owner() RETURNS boolean LANGUAGE sql AS $$ SELECT coalesce(private.my_role()='developer',false) $$;
${old
  .slice(start, old.indexOf("$$;", start) + 3)
  .replaceAll("'owner'", "'developer'")

  .replace("status = _status,", "status = _status::text,")}
`);
  await db.exec(await sql("../../supabase/migrations/20261229130000_member_lifecycle.sql"));
  await db.exec(
    await sql("../../supabase/migrations/20261229133000_member_storage_preservation.sql"),
  );
  // Reproduce the existing qualified Storage read policy in this disposable fixture.
  await db.exec(`RESET ROLE; ALTER TABLE public.lead_assets ENABLE ROW LEVEL SECURITY;
  GRANT SELECT ON public.lead_assets TO authenticated;
  CREATE POLICY fixture_asset_read ON public.lead_assets FOR SELECT TO authenticated
  USING(organization_id=private.current_org() AND private.can_view_lead(lead_id));
  CREATE POLICY fixture_storage_read ON storage.objects FOR SELECT TO authenticated
  USING(bucket_id='lead-assets' AND EXISTS(SELECT FROM public.lead_assets a
  WHERE a.storage_path=storage.objects.name AND a.organization_id=private.current_org()
  AND private.can_view_lead(a.lead_id)));`);
  const preview = (target, scope = "account") => call("crm_member_preview", [target, scope]);
  const retire = (target, plan, step = "prepare") =>
    call("crm_member_retire", [dev, target, plan.scope, plan.revision, null, "DELETE", step]);
  await actor(employee);
  await assert.rejects(preview(manager), /Developer/);
  await actor(dev);
  await assert.rejects(preview(dev), /Developer/);
  await assert.rejects(preview(outside), /Developer/);
  await assert.rejects(retire(employee, await preview(employee)), /permission denied/);
  await call("crm_set_reporting_manager", [employee, manager]);
  await assert.rejects(call("set_member_status", [manager, "deactivated"]), /Reports changed/);
  const reports = (await preview(manager)).reports;
  assert.ok(reports.includes(employee));
  await call("crm_member_status", [manager, "deactivated", null, reports]);
  await actor(manager);
  assert.equal((await one("SELECT private.current_org() AS org")).org, null);
  await actor(dev);
  await call("set_member_status", [manager, "active"]);
  await db.exec("RESET ROLE");
  await assert.rejects(
    db.query("UPDATE profiles SET status='deactivated' WHERE id=$1", [dev]),
    /active Developer/,
  );
  const u = id(88881),
    l = id(88882);
  await db.exec(`INSERT INTO auth.users VALUES('${u}');
INSERT INTO profiles(id,organization_id,status,primary_team_id) VALUES('${u}','${org}','active','${team}');
INSERT INTO user_roles VALUES('${org}','${u}','employee');
INSERT INTO leads(id,organization_id,owner_id,created_by) VALUES('${l}','${org}','${u}','${u}');
INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('profile-pictures','${u}/portrait','${u}');
INSERT INTO crm_opportunities(organization_id,lead_id,employee_id,created_by,name,estimated_value,stage) VALUES('${org}','${l}','${u}','${u}','Project',500,'identified');
INSERT INTO crm_customer_visits(organization_id,lead_id,employee_id,arrived_at,source,status) VALUES('${org}','${l}','${u}',now(),'manual','confirmed');
INSERT INTO lead_assets(id,organization_id,lead_id,uploaded_by,ready,storage_path) VALUES('${id(88883)}','${org}','${l}','${u}',true,'${org}/${l}/${id(88883)}');
INSERT INTO storage.objects VALUES('lead-assets','${org}/${l}/${id(88883)}','${u}');
INSERT INTO crm_sales_orders(organization_id,lead_id,employee_id,created_by,ordered_on,total,status) VALUES('${org}','${l}','${u}','${u}',current_date,250,'confirmed');
INSERT INTO employee_locations(organization_id,user_id,latitude,longitude) VALUES('${org}','${u}',23,90);`);
  await actor(dev);
  const blocked = await preview(u);
  assert.equal(blocked.counts["Blocking storage references"], 0);
  assert.equal(blocked.counts["Preserve protected files"], 1);
  await db.exec(
    `RESET ROLE; INSERT INTO storage.objects VALUES('unknown-bucket','unknown','${u}')`,
  );
  await actor(dev);
  const unknown = await preview(u);
  assert.equal(unknown.counts["Blocking storage references"], 1);
  assert.deepEqual(unknown.blockedBuckets, ["unknown-bucket"]);
  await actor(dev, "service_role");
  await assert.rejects(retire(u, unknown), /storage ownership/);
  await db.exec("RESET ROLE; DELETE FROM storage.objects WHERE bucket_id='unknown-bucket'");
  await actor(dev);
  const stale = await preview(u, "exclusive");
  assert.equal(stale.counts["Delete sales"], 1);
  assert.equal(stale.counts["Delete projects"], 1);
  assert.equal(stale.counts["Delete visits"], 1);
  assert.equal(stale.counts["Delete exclusive files"], 1);
  assert.equal(stale.counts["Remove location samples"], 1);
  assert.equal(stale.counts["Delete sales BDT"], "250.00");
  await db.exec(
    `RESET ROLE;INSERT INTO tasks(organization_id,title,created_by,assigned_to) VALUES('${org}','Test','${u}','${u}')`,
  );
  await actor(dev, "service_role");
  await assert.rejects(retire(u, stale), /Review impact/);
  await actor(dev);
  const plan = await preview(u, "exclusive");
  await actor(dev, "service_role");
  const job = await retire(u, plan);
  assert.equal(job.pictures.length, 1);
  await retire(u, plan, "storage_failed");
  assert.deepEqual(await retire(u, plan), job);
  await assert.rejects(retire(u, plan, "finish"), /incomplete/);
  await db.exec("RESET ROLE");
  assert.equal(
    (await one("SELECT count(*)::int n FROM crm_sales_orders WHERE employee_id=$1", [u])).n,
    0,
  );
  await assert.rejects(
    db.query("INSERT INTO tasks(organization_id,assigned_to) VALUES($1,$2)", [org, u]),
    /Inactive/,
  );
  await db.exec(
    `DELETE FROM storage.objects WHERE owner_id='${u}';DELETE FROM auth.users WHERE id='${u}'`,
  );
  await actor(dev, "service_role");
  assert.ok((await retire(u, plan, "finish")).done);
  assert.ok((await retire(u, plan)).done);
  await actor(dev);
  const shared = id(88890),
    customer = id(88891),
    asset = id(88892);
  const path = `${org}/${customer}/${asset}`;
  await db.exec(`RESET ROLE; INSERT INTO auth.users VALUES('${shared}');
 INSERT INTO profiles(id,organization_id,status,primary_team_id) VALUES('${shared}','${org}','active','${team}');
 INSERT INTO user_roles VALUES('${org}','${shared}','employee');
 INSERT INTO leads(id,organization_id,owner_id,created_by) VALUES('${customer}','${org}','${dev}','${dev}');
 INSERT INTO lead_assets(id,organization_id,lead_id,uploaded_by,ready,storage_path) VALUES('${asset}','${org}','${customer}','${shared}',true,'${path}');
 INSERT INTO storage.objects VALUES('lead-assets','${path}','${shared}');
 INSERT INTO comm_attachments(organization_id,source_asset_id,bucket,storage_path) VALUES('${org}','${asset}','lead-assets','${path}');`);
  await actor(dev);
  const sharedPlan = await preview(shared);
  assert.equal(sharedPlan.counts["Preserve protected files"], 1);
  assert.equal(sharedPlan.counts["Blocking storage references"], 0);
  await actor(dev, "service_role");
  const sharedJob = await retire(shared, sharedPlan);
  const f = sharedJob.preserve[0];
  const step = (action) =>
    call("crm_member_storage_step", [dev, shared, sharedPlan.revision, f.id, action]);
  await assert.rejects(retire(shared, sharedPlan, "verify_storage"), /Storage references/);
  await actor(dev);
  await assert.rejects(step("check"), /permission denied/);
  await actor(dev, "service_role");
  await assert.rejects(step("switch"), /verification failed/);
  await db.exec(
    `RESET ROLE; INSERT INTO storage.objects VALUES('lead-assets','${f.destination}',NULL)`,
  );
  await actor(dev, "service_role");
  assert.equal(await step("switch"), "switched");
  await db.exec("RESET ROLE");
  assert.equal(
    (await one("SELECT storage_path FROM lead_assets WHERE id=$1", [asset])).storage_path,
    f.destination,
  );
  assert.equal(
    (await one("SELECT storage_path FROM comm_attachments WHERE source_asset_id=$1", [asset]))
      .storage_path,
    f.destination,
  );
  await actor(dev, "service_role");
  await assert.rejects(step("removed"), /incomplete/);
  await assert.rejects(retire(shared, sharedPlan, "verify_storage"), /Storage references/);
  await db.exec(`RESET ROLE; DELETE FROM storage.objects WHERE name='${path}'`);
  await actor(dev, "service_role");
  assert.equal(await step("removed"), "removed");
  assert.equal((await retire(shared, sharedPlan, "verify_storage")).done, false);
  await db.exec(`RESET ROLE; DELETE FROM auth.users WHERE id='${shared}'`);
  await actor(dev, "service_role");
  assert.ok((await retire(shared, sharedPlan, "finish")).done);
  await db.exec("RESET ROLE");
  assert.equal(
    (await one("SELECT count(*)::int n FROM storage.objects WHERE name=$1", [f.destination])).n,
    1,
  );
  assert.equal((await one("SELECT count(*)::int n FROM auth.users WHERE id=$1", [shared])).n, 0);
  await actor(dev);
  assert.equal(
    (await one("SELECT count(*)::int n FROM storage.objects WHERE name=$1", [f.destination])).n,
    1,
  );
  assert.equal(
    (await one("SELECT count(*)::int n FROM public.crm_map_members() WHERE id=$1", [shared])).n,
    0,
  );
  await actor(outside);
  assert.equal(
    (await one("SELECT count(*)::int n FROM storage.objects WHERE name=$1", [f.destination])).n,
    0,
  );
  await actor(dev);
  const keep = await preview(employee);
  await actor(dev, "service_role");
  await retire(employee, keep);
  await db.exec("RESET ROLE");
  assert.equal(
    (
      await one(
        "SELECT count(*)::int n FROM crm_sales_orders WHERE employee_id=$1 OR created_by=$1",
        [employee],
      )
    ).n,
    keep.counts.Sales,
  );
  console.log(
    "Member retirement, reporting, account preservation, stale impact, authorization and retry passed.",
  );
}
