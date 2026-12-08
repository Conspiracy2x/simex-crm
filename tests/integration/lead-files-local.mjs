import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const id = (num) => `50000000-0000-4000-8000-${String(num).padStart(12, "0")}`;
const [org, otherOrg, owner, viewer, outsider, lead, otherLead, request, editor] = Array.from(
  { length: 9 },
  (_, i) => id(i + 1),
);
const sql = (name) =>
  readFile(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const actor = async (user, role = "authenticated") => {
  await db.exec(`RESET ROLE; SET ROLE ${role}`);
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [user]);
};
const reserve = async (target = lead, key = request) =>
  (
    await db.query(
      "SELECT * FROM public.reserve_lead_document($1,$2,'Scope.zip','application/zip',10,'internal','  Bid documents  ')",
      [target, key],
    )
  ).rows[0];
const edit = (ids, name, direction) =>
  db.query("SELECT public.update_lead_documents($1,$2,$3)", [ids, name, direction]);

try {
  await db.exec(
    await readFile(new URL("./communications-workspace-foundation.sql", import.meta.url), "utf8"),
  );
  await db.exec(`
    DROP TABLE public.lead_assets;
    CREATE TABLE storage.buckets(id text PRIMARY KEY, public boolean, allowed_mime_types text[]);
    ALTER TABLE storage.objects ADD COLUMN metadata jsonb;
    GRANT DELETE ON storage.objects TO authenticated;
    INSERT INTO storage.buckets VALUES ('lead-assets',false,ARRAY['application/pdf']),
      ('fixture-other',false,ARRAY['text/plain']);
    CREATE FUNCTION private.require_active() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
    DECLARE org uuid := private.current_org(); BEGIN
      IF org IS NULL THEN RAISE EXCEPTION 'Not permitted' USING ERRCODE='42501'; END IF;
      RETURN org;
    END $$;
    CREATE OR REPLACE FUNCTION private.can_edit_lead(uuid) RETURNS boolean LANGUAGE sql AS $$
      SELECT private.can_view_lead($1) AND private.my_role() IS DISTINCT FROM 'viewer'
    $$;
  `);
  const foundation = await sql("20261130051435_02697483-f0f4-4e08-b7d2-7bc37974b39e.sql");
  await db.exec(
    foundation.slice(
      foundation.indexOf("CREATE TABLE public.lead_assets"),
      foundation.indexOf("CREATE POLICY profile_picture_read"),
    ),
  );
  await db.exec(await sql("20261130052247_bc6f6b8c-31e9-476d-a554-87db1482c3f5.sql"));
  await db.exec(`
    REVOKE EXECUTE ON FUNCTION public.complete_lead_asset(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.complete_lead_asset(uuid) TO authenticated, service_role;
    INSERT INTO organizations VALUES ('${org}'), ('${otherOrg}');
    INSERT INTO profiles VALUES ('${owner}','${org}','Owner','active'),
      ('${viewer}','${org}','Viewer','active'), ('${outsider}','${otherOrg}','Outsider','active'),
      ('${editor}','${org}','Editor','active');
    INSERT INTO user_roles VALUES ('${org}','${viewer}','viewer');
    INSERT INTO leads(id,organization_id,owner_id) VALUES ('${lead}','${org}',null),
      ('${otherLead}','${otherOrg}','${outsider}');
    INSERT INTO lead_assets(organization_id,lead_id,name,mime_type,size_bytes,direction,category,storage_path,uploaded_by,ready)
      VALUES ('${org}','${lead}','Legacy.pdf','application/pdf',100,'incoming','file','legacy','${owner}',true);
  `);
  await db.exec(await sql("20261208061330_lead_file_manager.sql"));
  assert.deepEqual(
    (await db.query("SELECT id,public,allowed_mime_types FROM storage.buckets ORDER BY id")).rows,
    [
      { id: "fixture-other", public: false, allowed_mime_types: ["text/plain"] },
      {
        id: "lead-assets",
        public: false,
        allowed_mime_types: [
          "application/pdf",
          "application/vnd.ms-powerpoint",
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "application/zip",
        ],
      },
    ],
  );

  await actor(owner);
  const file = await reserve();
  const legacy = (
    await db.query("SELECT id,description,direction FROM lead_assets WHERE name='Legacy.pdf'")
  ).rows[0];
  assert.equal(legacy.description, null);
  assert.equal(legacy.direction, "incoming");
  assert.equal(file.description, "Bid documents");
  assert.equal(file.direction, "internal");
  assert.equal((await reserve()).id, file.id);
  assert.equal(file.ready, false);
  await assert.rejects(
    db.query("SELECT public.complete_lead_asset($1)", [file.id]),
    /Upload missing/,
  );
  await assert.rejects(edit([file.id], "Unready.zip", null), /Not permitted/);
  await db.query("INSERT INTO storage.objects VALUES ('lead-assets',$1,$2)", [
    file.storage_path,
    { size: 10, mimetype: file.mime_type },
  ]);
  await db.query("SELECT public.complete_lead_asset($1)", [file.id]);
  await db.query("SELECT public.complete_lead_asset($1)", [file.id]);
  assert.equal((await reserve()).ready, true);
  await assert.rejects(edit([file.id, id(99)], null, "outgoing"), /Not permitted/);
  assert.equal((await reserve()).direction, "internal");
  await edit([file.id, legacy.id], null, "outgoing");
  await edit([file.id], " Revised scope.zip ", null);
  await edit([file.id], "Revised scope.zip", null);
  const updated = await reserve();
  assert.deepEqual(
    [updated.id, updated.storage_path, updated.name, updated.direction],
    [file.id, file.storage_path, "Revised scope.zip", "outgoing"],
  );
  await assert.rejects(
    db.query("UPDATE lead_assets SET name='Bypass' WHERE id=$1", [file.id]),
    /permission denied/,
  );

  await actor(viewer);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM lead_assets")).rows[0].n, 2);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM storage.objects")).rows[0].n, 1);
  await assert.rejects(reserve(), /Not permitted/);
  await assert.rejects(edit([file.id], "Bypass.zip", null), /Not permitted/);
  await db.query("DELETE FROM storage.objects WHERE name=$1", [file.storage_path]);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM storage.objects")).rows[0].n, 1);

  await actor(outsider);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM lead_assets")).rows[0].n, 0);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM storage.objects")).rows[0].n, 0);
  await assert.rejects(reserve(), /Not permitted/);
  await assert.rejects(edit([file.id], "Bypass.zip", null), /Not permitted/);
  const foreign = await reserve(otherLead);
  assert.notEqual(foreign.id, file.id);
  await actor(editor);
  await assert.rejects(
    db.query("SELECT public.complete_lead_asset($1)", [file.id]),
    /Not permitted/,
  );
  await actor(viewer, "anon");
  await assert.rejects(reserve(), /permission denied/);
  await assert.rejects(edit([file.id], "Bypass.zip", null), /permission denied/);

  await actor(owner);
  await assert.rejects(
    db.query("SELECT public.delete_lead_asset($1)", [file.id]),
    /Remove stored file first/,
  );
  await db.query("DELETE FROM storage.objects WHERE name=$1", [file.storage_path]);
  await db.query("SELECT public.delete_lead_asset($1)", [file.id]);
  await db.exec("RESET ROLE");
  assert.deepEqual(
    (await db.query("SELECT action FROM audit_logs ORDER BY action")).rows.map(
      ({ action }) => action,
    ),
    ["file.deleted", "file.updated", "file.updated", "file.updated", "file.uploaded"],
  );
  console.log(
    "Lead file SQL fixtures passed: legacy data, safe retries, audit, bulk atomicity, private storage and role/organization restrictions.",
  );
} finally {
  await db.close();
}
