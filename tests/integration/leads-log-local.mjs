import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const id = (n) => `12000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [
  org,
  otherOrg,
  admin,
  owner,
  manager,
  unrelated,
  foreign,
  lead,
  deleted,
  restricted,
  task,
  conversation,
  msg,
  team,
  otherLead,
] = Array.from({ length: 15 }, (_, index) => id(index + 1));
const actor = async (user, role = "authenticated") => {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
};
const log = async (args = "_period => 'all'") =>
  (await db.query(`SELECT public.get_leads_log(${args}) v`)).rows[0].v;
const audit = (user, target, action, oldValues, newValues, date = "2026-12-06T18:30:00Z") =>
  db.query("INSERT INTO public.audit_logs VALUES (gen_random_uuid(),$1,$2,$3,'lead',$4,$5,$6,$7)", [
    org,
    user,
    action,
    target,
    oldValues,
    newValues,
    date,
  ]);

try {
  await db.exec(
    await readFile(new URL("./communications-workspace-foundation.sql", import.meta.url), "utf8"),
  );
  await db.exec(`
    ALTER FUNCTION private.current_org() SET search_path = public;
    ALTER FUNCTION private.my_role() SET search_path = public;
    ALTER TABLE public.leads ADD COLUMN name text, ADD COLUMN description text, ADD COLUMN locked_in_value numeric;
    ALTER TABLE public.audit_logs ADD COLUMN id uuid DEFAULT gen_random_uuid(),
      ADD COLUMN old_values jsonb, ADD COLUMN created_at timestamptz DEFAULT now();
    -- Match the column order and behavior of the production audit source.
    DROP TABLE public.audit_logs;
    CREATE TABLE public.audit_logs (id uuid PRIMARY KEY, organization_id uuid, actor_id uuid,
      action text, entity_type text, entity_id uuid, old_values jsonb, new_values jsonb, created_at timestamptz);
    REVOKE ALL ON public.audit_logs FROM authenticated;
    CREATE TABLE public.lead_activities (id uuid PRIMARY KEY, organization_id uuid, lead_id uuid,
      user_id uuid, type text, description text, created_at timestamptz NOT NULL DEFAULT now(), occurred_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.teams (id uuid PRIMARY KEY, organization_id uuid, name text);
    CREATE TABLE public.tasks (id uuid PRIMARY KEY, organization_id uuid, lead_id uuid, title text,
      description text, status text, due_at timestamptz, assigned_to uuid, priority text);
    CREATE TABLE public.comm_conversations (id uuid PRIMARY KEY, organization_id uuid, lead_id uuid, channel text, allowed uuid);
    CREATE TABLE public.comm_target_rules (organization_id uuid);
    CREATE TABLE public.comm_notes (id uuid PRIMARY KEY, conversation_id uuid, author_id uuid, body text);
    CREATE TABLE public.comm_messages (id uuid PRIMARY KEY, conversation_id uuid, sender_id uuid, status text, direction text, body text);
    CREATE TABLE private.activity_signals (payload jsonb, event text, topic text, private boolean);
    CREATE OR REPLACE FUNCTION realtime.send(jsonb, text, text, boolean) RETURNS void
    LANGUAGE sql AS 'INSERT INTO private.activity_signals VALUES ($1,$2,$3,$4)';
    CREATE FUNCTION private.manages_team(uuid) RETURNS boolean LANGUAGE sql STABLE AS
      'SELECT $1 = ''${team}''::uuid AND auth.uid() = ''${manager}''::uuid';
    CREATE OR REPLACE FUNCTION private.can_view_lead(_lead uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT EXISTS (SELECT FROM public.leads l WHERE l.id=$1 AND l.deleted_at IS NULL
        AND l.organization_id=private.current_org()
        AND (l.owner_id=auth.uid() OR private.is_org_admin() OR private.manages_team(l.team_id)))
    $$;
    ALTER FUNCTION private.is_org_admin() SET search_path = public;
    CREATE FUNCTION private.can_view_conversation(uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT EXISTS (SELECT FROM public.comm_conversations WHERE id=$1 AND organization_id=private.current_org() AND allowed=auth.uid())
    $$;
    INSERT INTO public.organizations VALUES ('${org}'),('${otherOrg}');
    INSERT INTO public.profiles(id,organization_id,full_name,status) VALUES
      ('${admin}','${org}','Developer One','active'),('${owner}','${org}','Field Employee','active'),
      ('${manager}','${org}','Team Manager','active'),('${unrelated}','${org}','Other Employee','active'),
      ('${foreign}','${otherOrg}','Other Organization','active');
    INSERT INTO public.user_roles VALUES
      ('${org}','${admin}','developer'),('${org}','${owner}','employee'),('${org}','${manager}','manager'),
      ('${org}','${unrelated}','employee'),('${otherOrg}','${foreign}','developer');
    INSERT INTO public.teams VALUES ('${team}','${org}','Infrastructure');
    INSERT INTO public.leads(id,organization_id,owner_id,team_id,company_name,name,deleted_at) VALUES
      ('${lead}','${org}','${owner}','${team}','Alpha Infrastructure','Bridge Package',null),
      ('${deleted}','${org}','${owner}','${team}','Archive Company','Old Project',now()),
      ('${restricted}','${org}','${unrelated}',null,'Hidden Company','Restricted Project',null),
      ('${otherLead}','${otherOrg}','${foreign}',null,'Outside Company','Foreign Project',null);
    INSERT INTO public.comm_conversations VALUES ('${conversation}','${org}','${lead}','whatsapp','${owner}');
  `);
  // Existing records predate installation.
  await audit(
    owner,
    lead,
    "lead.created",
    null,
    { name: "Bridge Package" },
    "2026-12-05T12:00:00Z",
  );
  await audit(
    owner,
    lead,
    "lead.updated",
    { progress: 40, estimated_value: 2000000, phone: "old", latitude: 22 },
    {
      progress: 75,
      estimated_value: 3000000,
      phone: "new",
      latitude: 23,
      extra: "SECRET-DO-NOT-EXPOSE",
    },
  );
  await audit(owner, lead, "lead.progress_updated", { progress: 40 }, { progress: 75 });
  await audit(owner, lead, "lead.project_automatically_locked", null, { value: "3000000.00" });
  await audit(
    owner,
    lead,
    "lead.updated",
    { progress: 75 },
    { progress: 75 },
    "2026-12-06T18:31:00Z",
  );
  await audit(admin, deleted, "lead.deleted", { name: "Old Project" }, null);
  await audit(unrelated, restricted, "lead.created", null, { name: "Restricted Project" });
  await audit(
    owner,
    lead,
    "lead.collaborator_added",
    null,
    { user_id: unrelated, role: "viewer" },
    "2026-12-06T17:01:00Z",
  );
  await audit(
    owner,
    lead,
    "lead.collaborator_added",
    null,
    { user_id: unrelated, role: "viewer" },
    "2026-12-06T17:02:00Z",
  );
  await audit(
    owner,
    lead,
    "lead.collaborator_added",
    null,
    { user_id: unrelated, role: "editor" },
    "2026-12-06T17:03:00Z",
  );
  await db.exec(
    await readFile(
      new URL("../../supabase/migrations/20261207083826_leads_log.sql", import.meta.url),
      "utf8",
    ),
  );

  await db.exec(
    await readFile(
      new URL(
        "../../supabase/migrations/20261207092750_active_locked_projects_log.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await db.query("UPDATE leads SET locked_in_value=3000000 WHERE id=$1", [lead]);

  // Real triggers record writes after installation. Unchanged field saves and status acknowledgements are deduplicated.
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [owner]);
  await db.query(
    "INSERT INTO public.tasks VALUES ($1,$2,$3,'Call the site','internal details','pending',now(),$4,'normal')",
    [task, org, lead, owner],
  );
  await db.query("UPDATE public.tasks SET status='completed' WHERE id=$1", [task]);
  await db.query("UPDATE public.tasks SET status='completed' WHERE id=$1", [task]);
  await db.query(
    "INSERT INTO public.lead_activities (id,organization_id,lead_id,user_id,type,description,occurred_at) VALUES ($1,$2,$3,$4,'note','Site note',now())",
    [id(17), org, lead, owner],
  );
  await db.query("UPDATE public.lead_activities SET description='Updated site note' WHERE id=$1", [
    id(17),
  ]);
  await db.query("DELETE FROM public.lead_activities WHERE id=$1", [id(17)]);
  await db.query("INSERT INTO public.comm_notes VALUES ($1,$2,$3,'SECRET-COMMUNICATION-NOTE')", [
    id(16),
    conversation,
    owner,
  ]);
  await db.query(
    "INSERT INTO public.comm_messages VALUES ($1,$2,$3,'pending','outbound','SECRET-WHATSAPP-BODY')",
    [msg, conversation, owner],
  );
  await db.query("UPDATE public.comm_messages SET status='sent' WHERE id=$1", [msg]);
  await db.query("UPDATE public.comm_messages SET status='delivered' WHERE id=$1", [msg]);
  await db.query(
    "INSERT INTO public.comm_messages VALUES ($1,$2,null,'received','inbound','SECRET-INBOUND-BODY')",
    [id(18), conversation],
  );
  await db.query("INSERT INTO public.comm_target_rules VALUES ($1)", [org]);

  await db.query(
    "INSERT INTO public.lead_assets(id,organization_id,lead_id,ready,name) VALUES ($1,$2,$3,true,'Saved quote')",
    [id(19), org, lead],
  );
  await db.exec("BEGIN");
  await db.query(
    "INSERT INTO public.lead_assets(id,organization_id,lead_id,ready,name) VALUES ($1,$2,$3,false,'Uploaded contract')",
    [id(20), org, lead],
  );
  await db.query("UPDATE public.lead_assets SET ready=true WHERE id=$1", [id(20)]);
  await db.query(
    "INSERT INTO public.audit_logs VALUES (gen_random_uuid(),$1,$2,'file.uploaded','lead',$3,null,jsonb_build_object('file_id',$4::text,'name','Uploaded contract'),now())",
    [org, owner, lead, id(20)],
  );
  await db.exec("COMMIT");
  await db.query("DELETE FROM public.lead_assets WHERE id=$1", [id(19)]);

  await audit(
    owner,
    lead,
    "file.updated",
    { file_id: id(20), name: "Uploaded contract", direction: "incoming" },
    {
      file_id: id(20),
      name: "Signed contract",
      direction: "incoming",
      private_path: "SECRET-FILE-PATH",
    },
    "2026-12-07T09:01:00Z",
  );
  await db.exec(
    await readFile(
      new URL(
        "../../supabase/migrations/20261208064212_lead_file_activity_log.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  await audit(
    owner,
    lead,
    "file.updated",
    { file_id: id(20), name: "Signed contract", direction: "incoming" },
    { file_id: id(20), name: "Signed contract", direction: "internal" },
    "2026-12-07T09:02:00Z",
  );

  await actor(owner);
  const own = await log();
  const access = own.rows.filter((row) => row.actions.includes("lead.collaborator_added"));
  assert.equal(access.length, 2);
  assert.deepEqual(access[0].details[0].changes, [
    { field: "role", before: "viewer", after: "editor" },
  ]);
  assert.equal(own.rows.filter((row) => row.actions.includes("file.uploaded")).length, 2);
  assert.equal(own.rows.filter((row) => row.actions.includes("file.deleted")).length, 1);
  const edits = own.rows.flatMap(({ details }) =>
    details.filter(({ action }) => action === "file.updated"),
  );
  assert.equal(edits.length, 2);
  assert(edits.every(({ category }) => category === "attachment"));
  assert.deepEqual(
    edits.map(({ changes }) => changes),
    [
      [{ field: "direction", before: "incoming", after: "internal" }],
      [{ field: "name", before: "Uploaded contract", after: "Signed contract" }],
    ],
  );
  assert(!JSON.stringify(own).includes("SECRET-FILE-PATH"));

  assert.equal(own.created, 1);
  assert.equal(own.updated, 1);
  assert.equal(own.locked, 1);
  assert.equal(own.deleted, 0);
  assert.equal(own.can_export, false);
  assert(own.rows.every((row) => row.lead_id === lead));
  const grouped = own.rows.find((row) => row.actions.includes("lead.project_automatically_locked"));
  assert.equal(grouped.details.length, 2);
  assert.equal(
    grouped.details.flatMap((detail) => detail.changes).find((c) => c.field === "progress").after,
    "75",
  );
  assert(!own.rows.some((row) => row.actions.includes("lead.progress_updated")));
  assert.equal(
    own.rows.filter((row) => row.actions.includes("communication.sent_whatsapp")).length,
    1,
  );
  assert.equal(own.rows.filter((row) => row.actions.includes("follow_up.completed")).length, 1);
  assert.equal(own.rows.filter((row) => row.actions.includes("follow_up.updated")).length, 0);
  assert(own.rows.some((row) => row.actions.includes("note.updated")));
  assert(own.rows.some((row) => row.actions.includes("note.deleted")));
  assert(!JSON.stringify(own).includes("SECRET"));
  assert.equal(
    (
      await log(
        `_period => 'custom', _from => '2026-12-07', _to => '2026-12-07', _actor => '${owner}', _category => 'contact', _source => 'employee', _team => '${team}', _search => 'bridge', _lead_search => 'alpha'`,
      )
    ).total,
    1,
  );
  assert.equal(
    (
      await log(
        "_period => 'custom', _from => '2026-12-06', _to => '2026-12-06', _category => 'contact'",
      )
    ).total,
    0,
  );
  assert.equal((await log("_period => 'all', _source => 'system'")).total, 1);
  assert((await log("_period => 'all', _oldest => true")).rows[0].actions.includes("lead.created"));
  await assert.rejects(log("_period => 'all', _export => true"), { code: "42501" });
  await assert.rejects(db.query("DELETE FROM private.leads_log_events"), { code: "42501" });

  await db.exec("RESET ROLE");
  await db.query("UPDATE leads SET locked_in_value=NULL WHERE id=$1", [lead]);
  await audit(owner, lead, "lead.project_unlocked", { value: "3000000.00" }, null);
  await actor(owner);
  const unlocked = await log("_period => 'all', _category => 'lock_in'");
  assert.equal(unlocked.locked, 0);
  assert(unlocked.rows.some((row) => row.actions.includes("lead.project_automatically_locked")));
  assert(unlocked.rows.some((row) => row.actions.includes("lead.project_unlocked")));
  await db.exec("RESET ROLE");
  await db.query("UPDATE leads SET locked_in_value=3000000 WHERE id=$1", [lead]);
  await audit(
    owner,
    lead,
    "lead.project_relocked",
    null,
    { value: "3000000.00" },
    "2026-12-07T01:00:00Z",
  );
  await actor(owner);
  assert.equal((await log("_period => 'all', _category => 'lock_in'")).locked, 1);

  await actor(manager);
  const management = await log("_period => 'all', _export => true");
  assert.equal(management.deleted, 1);
  assert.equal(management.rows.find((row) => row.lead_id === deleted).active_lead, false);
  assert(
    !management.rows.some(
      (row) =>
        row.lead_id === restricted || row.actions.some((a) => a.startsWith("communication.")),
    ),
  );
  await actor(admin);
  assert((await log()).rows.some((row) => row.lead_id === restricted));
  assert(!(await log()).rows.some((row) => row.actions.includes("communication.sent_whatsapp")));
  await actor(foreign);
  assert.equal((await log()).total, 0);
  await actor("", "anon");
  await assert.rejects(log(), { code: "42501" });

  await db.exec("RESET ROLE");
  const signals = (await db.query("SELECT * FROM private.activity_signals")).rows;
  assert(signals.some((event) => event.event === "access_changed"));
  assert(
    signals.every(
      (event) =>
        event.private &&
        event.topic === `leads-log:${org}` &&
        Object.keys(event.payload).length === 0,
    ),
  );
  await db.query("UPDATE public.leads SET deleted_at=null WHERE id=$1", [deleted]);
  await actor(manager);
  const restored = (await log()).rows.find((row) => row.actions.includes("lead.restored"));
  assert.equal(restored?.active_lead, true);
  await db.exec(`RESET ROLE; INSERT INTO private.leads_log_events (organization_id,lead_id,action)
    SELECT '${org}', '${lead}', 'note.added' FROM generate_series(1,45)`);
  await actor(owner);
  const pageOne = await log();
  const pageTwo = await log("_period => 'all', _page => 1");
  assert.equal(pageOne.rows.length, 40);
  assert(
    pageTwo.rows.length &&
      pageTwo.rows.every((second) => !pageOne.rows.some((first) => first.id === second.id)),
  );
  console.log(
    "Leads Log fixtures passed: history, grouped diffs, no-op suppression, privacy, combined filters, realtime signals and pagination.",
  );
  // Apply the category migration to the same isolated database and use the shipped audit trigger.
  await db.exec(`RESET ROLE;
    ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS status text DEFAULT 'new', ADD COLUMN IF NOT EXISTS next_follow_up_at timestamptz;
    ALTER TABLE public.tasks ADD COLUMN kind text, ADD COLUMN overdue_notified_at timestamptz;
    CREATE OR REPLACE FUNCTION private.write_audit(uuid, text, text, uuid, jsonb, jsonb)
    RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
      INSERT INTO public.audit_logs VALUES (gen_random_uuid(),$1,auth.uid(),$2,$3,$4,$5,$6,now());
    $$;
    ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
    CREATE POLICY fixture_read_lead ON public.leads FOR SELECT TO authenticated
      USING (private.can_view_lead(id));
    CREATE POLICY fixture_change_lead ON public.leads FOR UPDATE TO authenticated
      USING (organization_id = private.current_org() AND (owner_id = auth.uid() OR private.is_org_admin()));
    GRANT SELECT, UPDATE ON public.leads TO authenticated;
  `);
  const original = await readFile(
    new URL(
      "../../supabase/migrations/20261124113721_b37e9b79-4d72-4bfe-9cbb-59f3176b80bd.sql",
      import.meta.url,
    ),
    "utf8",
  );
  await db.exec(
    original.slice(
      original.indexOf("CREATE FUNCTION private.lead_after_write()"),
      original.indexOf("\n", original.indexOf("CREATE TRIGGER leads_after_write")),
    ),
  );
  const lockMigration = await readFile(
    new URL("../../supabase/migrations/20261206092157_project_lock_in.sql", import.meta.url),
    "utf8",
  );
  await db.exec(
    lockMigration.slice(
      lockMigration.indexOf("CREATE FUNCTION private.ring_secured_projects()"),
      lockMigration.indexOf("CREATE TRIGGER collaborators_secured_projects_refresh"),
    ),
  );
  const categoryMigration = await readFile(
    new URL("../../supabase/migrations/20261207102538_company_categories.sql", import.meta.url),
    "utf8",
  );
  await db.transaction(async (tx) => {
    await tx.exec(categoryMigration);
  });
  const first = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  assert.equal((await first("SELECT count(*)::int AS n FROM public.company_categories")).n, 38);
  assert.equal(
    (
      await first(
        "SELECT count(*)::int AS n FROM public.leads WHERE company_category_id IS NOT NULL",
      )
    ).n,
    0,
  );
  const otherCategory = (
    await first("SELECT id FROM public.company_categories WHERE organization_id=$1 LIMIT 1", [
      otherOrg,
    ])
  ).id;

  await actor(admin);
  const category = (
    await first(
      "INSERT INTO public.company_categories(organization_id,name,icon,display_order) VALUES ($1,'Fabrication','factory',10) RETURNING id",
      [org],
    )
  ).id;
  assert.equal(
    (
      await first(
        "SELECT count(*)::int AS n FROM public.company_categories WHERE organization_id=$1",
        [otherOrg],
      )
    ).n,
    0,
  );
  await assert.rejects(db.query("DELETE FROM public.company_categories WHERE id=$1", [category]), {
    code: "42501",
  });
  await assert.rejects(
    db.query(
      "INSERT INTO public.company_categories(organization_id,name,icon) VALUES ($1,'Foreign','factory')",
      [otherOrg],
    ),
    { code: "42501" },
  );

  await actor(owner);
  assert.equal(
    (
      await db.query("UPDATE public.company_categories SET name='Unauthorized' WHERE id=$1", [
        category,
      ])
    ).affectedRows,
    0,
  );
  await assert.rejects(
    db.query(
      "INSERT INTO public.company_categories(organization_id,name,icon) VALUES ($1,'Unauthorized','factory')",
      [org],
    ),
    { code: "42501" },
  );
  await assert.rejects(
    db.query("UPDATE public.leads SET company_category_id=$1 WHERE id=$2", [otherCategory, lead]),
    { code: "23514" },
  );
  assert.equal(
    (
      await db.query("UPDATE public.leads SET company_category_id=$1 WHERE id=$2", [
        category,
        restricted,
      ])
    ).affectedRows,
    0,
  );
  await db.query(
    "UPDATE public.leads SET company_category_id=$1, company_name='Alpha Fabrication' WHERE id=$2",
    [category, lead],
  );
  await db.query("UPDATE public.leads SET company_category_id=$1 WHERE id=$2", [category, lead]);
  await actor(admin);
  await db.query(
    "UPDATE public.company_categories SET active=false, name='Steel Fabrication', display_order=4 WHERE id=$1",
    [category],
  );
  assert.equal(
    (await first("SELECT display_order FROM public.company_categories WHERE id=$1", [category]))
      .display_order,
    4,
  );
  await assert.rejects(
    db.query("UPDATE public.leads SET company_category_id=$1 WHERE id=$2", [category, restricted]),
    { code: "23514" },
  );
  await actor(owner);
  assert.equal(
    (await first("SELECT company_category_id FROM public.leads WHERE id=$1", [lead]))
      .company_category_id,
    category,
  );
  const categoryLog = await log("_period => 'all', _search => 'Fabrication'");
  const categoryChanges = categoryLog.rows
    .flatMap((row) => row.details)
    .flatMap((detail) => detail.changes)
    .filter((change) => change.field === "company_category");
  assert.deepEqual(categoryChanges, [
    { field: "company_category", before: "Uncategorized", after: "Fabrication" },
  ]);
  await actor(unrelated);
  assert.equal((await log("_period => 'all', _search => 'Fabrication'")).total, 0);
  await actor("", "anon");
  await assert.rejects(db.query("SELECT * FROM public.company_categories"), { code: "42501" });

  await db.exec("RESET ROLE");
  const categorySignals = (
    await db.query("SELECT * FROM private.activity_signals WHERE topic=$1", [
      `secured-projects:${org}`,
    ])
  ).rows;
  assert(categorySignals.some((event) => event.event === "categories_changed" && event.private));
  assert(categorySignals.some((event) => event.event === "changed" && event.private));
  assert(categorySignals.every((event) => Object.keys(event.payload).length === 0));
  console.log(
    "Company category fixtures passed: seed preservation, write scope, foreign and inactive rejection, historical names, and private refresh signals.",
  );
  // Use the same private channel for active team and profile directory changes.
  await db.exec(`
    ALTER TABLE public.teams ADD COLUMN is_active boolean DEFAULT true, ADD COLUMN color text;
    ALTER TABLE public.profiles ADD COLUMN avatar_path text, ADD COLUMN avatar_url text,
      ADD COLUMN primary_team_id uuid;
    TRUNCATE private.activity_signals;
  `);
  await db.exec(
    await readFile(
      new URL(
        "../../supabase/migrations/20261208050953_map_directory_refresh.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const newTeam = id(30);
  const newProfile = id(31);
  await db.query("INSERT INTO public.teams(id,organization_id,name) VALUES ($1,$2,'New team')", [
    newTeam,
    org,
  ]);
  await db.query("UPDATE public.teams SET is_active=false WHERE id=$1", [newTeam]);
  await db.query("DELETE FROM public.teams WHERE id=$1", [newTeam]);
  await db.query(
    "INSERT INTO public.profiles(id,organization_id,full_name,status) VALUES ($1,$2,'New member','active')",
    [newProfile, org],
  );
  await db.query("UPDATE public.profiles SET full_name=full_name WHERE id=$1", [newProfile]);
  await db.query("UPDATE public.profiles SET avatar_path='fixture.png' WHERE id=$1", [newProfile]);
  await db.query("DELETE FROM public.profiles WHERE id=$1", [newProfile]);
  const directorySignals = (await db.query("SELECT * FROM private.activity_signals")).rows;
  assert.equal(directorySignals.length, 6);
  assert(
    directorySignals.every(
      ({ event, private: isPrivate, payload, topic }) =>
        event === "access_changed" &&
        isPrivate &&
        topic === `secured-projects:${org}` &&
        Object.keys(payload).length === 0,
    ),
  );
  console.log("Map directory fixtures passed: scoped private refresh on team and profile changes.");
} finally {
  await db.close();
}
