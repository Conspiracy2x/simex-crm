import { requireLocalSupabase } from "./local-target";
import { createClient } from "@supabase/supabase-js";
import { writeFile, readFile } from "node:fs/promises";
const fixturePath = "/tmp/browser/enhancements/fixture.json";
export async function runEnhancementChecks(keep = false) {
  const url = requireLocalSupabase(process.env["SUPABASE_URL"]),
    secret = process.env["SUPABASE_SERVICE_ROLE_KEY"],
    key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !secret || !key) throw Error("Supabase test credentials missing");
  const admin = createClient(url, secret, { auth: { persistSession: false } });
  const tag = `features-${Date.now()}`;
  let pass = 0,
    fail = 0;
  const check = (condition: boolean, name: string) => {
    if (condition) {
      pass++;
      console.log("  ✓ " + name);
    } else {
      fail++;
      console.log("  ✗ " + name);
    }
  };
  const requireData = <T>(result: { data: T | null; error: { message: string } | null }): T => {
    if (result.error || result.data === null)
      throw Error(result.error?.message ?? "Missing fixture data");
    return result.data;
  };
  const org = requireData(
    await admin
      .from("organizations")
      .insert({ name: `[TEST] ${tag}` })
      .select()
      .single(),
  );
  const settings = requireData(
    await admin.from("organization_settings").insert({ organization_id: org.id }).select().single(),
  );
  const north = requireData(
    await admin
      .from("teams")
      .insert({ organization_id: org.id, name: "Test North" })
      .select()
      .single(),
  );
  const south = requireData(
    await admin
      .from("teams")
      .insert({ organization_id: org.id, name: "Test South" })
      .select()
      .single(),
  );
  const users: Array<{
    id: string;
    email: string;
    password: string;
    role: string;
    session: unknown;
  }> = [];
  const paths: string[] = [];
  const avatarPaths: string[] = [];
  const leadIds: string[] = [];
  try {
    async function user(
      role: "developer" | "admin" | "manager" | "employee",
      team: string,
      name: string,
    ) {
      const email = `${tag}-${name}@example.com`,
        password = crypto.randomUUID() + "Aa1!";
      const u = requireData(
        await admin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,
          user_metadata: { full_name: `Test ${name}` },
        }),
      ).user;
      await admin
        .from("profiles")
        .update({ organization_id: org.id, status: "active", primary_team_id: team })
        .eq("id", u.id);
      await admin.from("user_roles").insert({ user_id: u.id, organization_id: org.id, role });
      await admin.from("team_memberships").insert({
        organization_id: org.id,
        user_id: u.id,
        team_id: team,
        role: role === "manager" ? "manager" : "member",
        is_primary: true,
      });
      const c = createClient(url as string, key as string, { auth: { persistSession: false } });
      const signed = requireData(await c.auth.signInWithPassword({ email, password }));
      users.push({ id: u.id, email, password, role, session: signed.session });
      return { id: u.id, c };
    }
    const D = await user("developer", north.id, "developer"),
      A = await user("admin", north.id, "admin"),
      M = await user("manager", north.id, "manager"),
      E = await user("employee", north.id, "employee"),
      X = await user("employee", south.id, "other");
    const outsider = requireData(
      await admin.auth.admin.createUser({
        email: `${tag}-outside@example.com`,
        password: crypto.randomUUID() + "Aa1!",
        email_confirm: true,
      }),
    ).user;
    users.push({ id: outsider.id, email: "", password: "", role: "outside", session: null });
    const anon = createClient(url, key, { auth: { persistSession: false } });
    const lead = requireData(
      await E.c
        .from("leads")
        .insert({
          name: "[TEST] Enhancement lead",
          organization_id: org.id,
          latitude: 23.8103,
          longitude: 90.4125,
          progress: 99,
        })
        .select()
        .single(),
    );
    leadIds.push(lead.id);
    check(lead.progress === 0, "new lead starts at 0% even if a client attempts to set progress");
    for (const p of [0, 100, 37, 15])
      check(
        !(await E.c.rpc("set_lead_progress", { _lead_id: lead.id, _progress: p })).error,
        `permitted user sets progress to ${p}%`,
      );
    for (const p of [-1, 101])
      check(
        !!(await E.c.rpc("set_lead_progress", { _lead_id: lead.id, _progress: p })).error,
        `progress rejects ${p}%`,
      );
    const after = requireData(await E.c.from("leads").select().eq("id", lead.id).single());
    check(
      after.progress === 15 && after.status === "new" && after.owner_id === null,
      "progress persists independently of status and ownership",
    );
    check(
      after.progress_updated_by === E.id && !!after.progress_updated_at,
      "progress records actor and server time",
    );
    check(
      !!(await X.c.rpc("set_lead_progress", { _lead_id: lead.id, _progress: 50 })).error,
      "other team cannot change progress",
    );
    check(
      !!(await anon.rpc("set_lead_progress", { _lead_id: lead.id, _progress: 50 })).error,
      "unsigned caller cannot change progress",
    );
    check(
      !!(await E.c.from("leads").update({ progress: 75 }).eq("id", lead.id)).error,
      "direct progress update cannot bypass audit",
    );
    check(
      !(await M.c.rpc("set_lead_progress", { _lead_id: lead.id, _progress: 25 })).error,
      "authorized manager changes progress",
    );
    const audit = requireData(
      await D.c
        .from("audit_logs")
        .select("id")
        .eq("entity_id", lead.id)
        .eq("action", "lead.progress_updated"),
    );
    check(audit.length >= 5, "progress changes are audited");
    const note = requireData(
      await E.c
        .from("personal_notes")
        .insert({
          organization_id: org.id,
          title: "Private test note",
          content: "Only author may read",
        })
        .select()
        .single(),
    );
    for (const [name, c] of [
      ["Developer", D.c],
      ["Admin", A.c],
      ["Manager", M.c],
      ["Employee", X.c],
    ] as const) {
      const r = await c.from("personal_notes").select().eq("id", note.id);
      check(!r.error && r.data.length === 0, `${name} cannot read another user’s notes`);
      const u = await c.from("personal_notes").update({ title: "hack" }).eq("id", note.id).select();
      check(!!u.error || u.data?.length === 0, `${name} cannot edit another user’s notes`);
      const d = await c.from("personal_notes").delete().eq("id", note.id).select();
      check(!!d.error || d.data?.length === 0, `${name} cannot delete another user’s notes`);
    }
    check(
      !!(
        await X.c
          .from("personal_notes")
          .insert({ organization_id: org.id, user_id: E.id, title: "Spoof" })
      ).error,
      "note ownership cannot be forged",
    );
    check(
      !!(
        await E.c
          .from("personal_notes")
          .insert({ organization_id: settings.organization_id + "bad", title: "Cross tenant" })
      ).error,
      "notes reject wrong organization",
    );
    check(
      !(await E.c.from("personal_notes").update({ content: "Edited" }).eq("id", note.id)).error,
      "author edits private notes",
    );
    check(
      !(await E.c.from("personal_notes").delete().eq("id", note.id)).error,
      "author deletes private notes",
    );
    const txt = new Blob(["Incoming client document"], { type: "text/plain" });
    let fileId = "";
    for (const direction of ["incoming", "outgoing"]) {
      const a = requireData(
        await E.c.rpc("reserve_lead_asset", {
          _lead_id: lead.id,
          _name: `${direction}.txt`,
          _mime_type: "text/plain",
          _size: txt.size,
          _direction: direction,
          _category: "file",
        }),
      );
      paths.push(a.storage_path);
      fileId = a.id;
      check(
        !(
          await E.c.storage
            .from("lead-assets")
            .upload(a.storage_path, txt, { contentType: "text/plain" })
        ).error,
        `${direction} lead file uploads`,
      );
      const complete = await E.c.rpc("complete_lead_asset", { _id: a.id });
      check(
        !complete.error,
        `${direction} file validates and becomes ready ${complete.error?.message ?? ""}`,
      );
      check(
        !(await M.c.storage.from("lead-assets").download(a.storage_path)).error,
        "authorized manager downloads lead file",
      );
      check(
        !!(await X.c.storage.from("lead-assets").download(a.storage_path)).error,
        "other team cannot download lead file",
      );
      check(
        !!(await anon.storage.from("lead-assets").download(a.storage_path)).error,
        "anonymous direct download is blocked",
      );
      check(
        !!(await X.c.storage.from("lead-assets").createSignedUrl(a.storage_path, 900)).error,
        "unauthorized user cannot create sharing link",
      );
      const signed = requireData(
        await E.c.storage
          .from("lead-assets")
          .createSignedUrl(a.storage_path, 900, { download: a.name }),
      );
      const response = await fetch(signed.signedUrl);
      check(
        response.ok && (await response.text()).includes("Incoming client"),
        "authorized expiring sharing link downloads without login",
      );
      check(
        !!(await X.c.rpc("delete_lead_asset", { _id: a.id })).error,
        "other team cannot delete file metadata",
      );
    }
    const png = new Blob(
      [
        Uint8Array.from(
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT1cAAAAASUVORK5CYII=",
            "base64",
          ),
        ),
      ],
      { type: "image/png" },
    );
    const picture = requireData(
      await E.c.rpc("reserve_lead_asset", {
        _lead_id: lead.id,
        _name: "site.png",
        _mime_type: "image/png",
        _size: png.size,
        _direction: "incoming",
        _category: "picture",
      }),
    );
    paths.push(picture.storage_path);
    check(
      !(
        await E.c.storage
          .from("lead-assets")
          .upload(picture.storage_path, png, { contentType: "image/png" })
      ).error,
      "lead picture uploads",
    );
    check(
      !(await E.c.rpc("complete_lead_asset", { _id: picture.id })).error,
      "lead picture persists separately from files",
    );
    check(
      !!(
        await E.c.rpc("reserve_lead_asset", {
          _lead_id: lead.id,
          _name: "bad.svg",
          _mime_type: "image/svg+xml",
          _size: 10,
          _direction: "incoming",
          _category: "picture",
        })
      ).error,
      "backend rejects unsafe picture types",
    );
    check(
      !!(
        await E.c.rpc("reserve_lead_asset", {
          _lead_id: lead.id,
          _name: "large.pdf",
          _mime_type: "application/pdf",
          _size: 20971521,
          _direction: "incoming",
          _category: "file",
        })
      ).error,
      "backend enforces 20 MB file limit",
    );
    check(
      !!(
        await X.c.rpc("reserve_lead_asset", {
          _lead_id: lead.id,
          _name: "spoof.txt",
          _mime_type: "text/plain",
          _size: 10,
          _direction: "incoming",
          _category: "file",
        })
      ).error,
      "other team cannot upload against a lead",
    );
    const pf = requireData(await E.c.from("profiles").select().eq("id", E.id).single());
    check(pf.onboarding_completed_at === null, "new approved member requires first-login setup");
    const avatar = `${E.id}/${crypto.randomUUID()}`;
    avatarPaths.push(avatar);
    check(
      !(
        await E.c.storage.from("profile-pictures").upload(avatar, png, { contentType: "image/png" })
      ).error,
      "employee uploads private profile picture",
    );
    check(
      !!(
        await X.c.storage
          .from("profile-pictures")
          .upload(`${E.id}/${crypto.randomUUID()}`, png, { contentType: "image/png" })
      ).error,
      "cannot upload another member’s picture",
    );
    check(
      !(
        await E.c.rpc("save_my_profile", {
          _name: "Test Employee",
          _gender: "prefer_not_to_say",
          _job_title: "Site engineer",
          _avatar_path: avatar,
        })
      ).error,
      "profile setup saves optional fields and picture",
    );
    const setup = requireData(await E.c.from("profiles").select().eq("id", E.id).single());
    check(
      !!setup.onboarding_completed_at &&
        setup.avatar_path === avatar &&
        setup.primary_team_id === north.id,
      "setup completes once and preserves assigned team",
    );
    check(
      !!(await E.c.from("profiles").update({ onboarding_completed_at: null }).eq("id", E.id)).error,
      "employee cannot reset onboarding directly",
    );
    check(
      !!(await X.c.rpc("reset_member_onboarding", { _user_id: E.id })).error,
      "employee cannot reset onboarding through admin action",
    );
    check(
      !(await D.c.rpc("reset_member_onboarding", { _user_id: E.id })).error,
      "Developer can reset onboarding",
    );
    check(
      !(await E.c.rpc("save_my_profile", { _name: "Test Employee" })).error,
      "optional fields and profile picture can be removed",
    );
    const removed = requireData(await E.c.from("profiles").select().eq("id", E.id).single());
    check(removed.avatar_path === null && removed.gender === null, "profile removal persists");
    check(
      !!(
        await E.c.rpc("save_my_profile", {
          _name: "Test Employee",
          _avatar_path: `${X.id}/unknown`,
        })
      ).error,
      "profile cannot reference another user’s picture",
    );
    const now = Date.now();
    const inside = requireData(await E.c.rpc("record_attendance", { _action: "in" }));
    check(
      !!(await E.c.rpc("record_attendance", { _action: "in" })).error,
      "duplicate active attendance check-in is rejected",
    );
    const ar = requireData(
      await E.c.from("attendance_sessions").select().eq("id", inside).single(),
    );
    check(
      Math.abs(Date.parse(ar.checked_in_at) - now) < 15000,
      "attendance uses server-generated timestamp",
    );
    check(
      !(await M.c.from("attendance_sessions").select().eq("id", inside)).error &&
        (await M.c.from("attendance_sessions").select().eq("id", inside)).data?.length === 1,
      "manager sees attendance in authorized team",
    );
    check(
      (await X.c.from("attendance_sessions").select().eq("id", inside)).data?.length === 0,
      "other employee cannot read attendance",
    );
    check(
      (await A.c.from("attendance_sessions").select().eq("id", inside)).data?.length === 1,
      "Admin sees organization attendance",
    );
    check(
      (await D.c.from("attendance_sessions").select().eq("id", inside)).data?.length === 1,
      "Developer sees organization attendance",
    );
    check(
      !!(
        await E.c
          .from("attendance_sessions")
          .update({ checked_in_at: "2000-01-01" })
          .eq("id", inside)
      ).error,
      "attendance timestamps cannot be forged by direct writes",
    );
    check(!(await E.c.rpc("record_attendance", { _action: "out" })).error, "employee checks out");
    check(
      !!(await E.c.rpc("record_attendance", { _action: "out" })).error,
      "checkout without active session is rejected",
    );
    check(
      !!(
        await E.c.rpc("save_attendance_settings", {
          _timezone: "Asia/Dhaka",
          _enabled: true,
          _latitude: 23.81,
          _longitude: 90.41,
        })
      ).error,
      "employee cannot configure attendance",
    );
    check(
      !(
        await D.c.rpc("save_attendance_settings", {
          _timezone: "Asia/Dhaka",
          _enabled: true,
          _latitude: 23.81,
          _longitude: 90.41,
          _radius: 200,
        })
      ).error,
      "Developer configures office geofence",
    );
    check(
      !!(await E.c.rpc("record_attendance", { _action: "in" })).error,
      "geofence requires coordinates when enabled",
    );
    check(
      !!(await E.c.rpc("record_attendance", { _action: "in", _latitude: 24, _longitude: 91 }))
        .error,
      "geofence rejects locations outside 200 metres",
    );
    check(
      !(await E.c.rpc("record_attendance", { _action: "in", _latitude: 23.81, _longitude: 90.41 }))
        .error,
      "geofence permits office location within 200 metres",
    );
    check(
      !(await E.c.rpc("record_attendance", { _action: "out", _latitude: 23.81, _longitude: 90.41 }))
        .error,
      "verified checkout saves location",
    );
    check(
      !(await D.c.rpc("save_attendance_settings", { _timezone: "Asia/Dhaka", _enabled: false }))
        .error,
      "office geofence can be disabled",
    );
    check(
      !!(
        await D.c.rpc("save_attendance_settings", {
          _timezone: "Invalid/Timezone",
          _enabled: false,
        })
      ).error,
      "backend rejects invalid organization timezone",
    );
    const lastFile = requireData(await E.c.from("lead_assets").select().eq("id", fileId).single());
    check(
      !(await E.c.storage.from("lead-assets").remove([lastFile.storage_path])).error,
      "authorized user deletes stored file",
    );
    check(
      !(await E.c.rpc("delete_lead_asset", { _id: fileId })).error,
      "authorized user deletes file details with audit history",
    );
    // Browser fixtures keep only this isolated organization; never change real records.
    if (keep && fail === 0) {
      await writeFile(
        fixturePath,
        JSON.stringify({
          orgId: org.id,
          users,
          paths,
          avatarPaths,
          leadIds,
          leadId: lead.id,
          url,
          key,
        }),
        { mode: 0o600 },
      );
      console.log("Isolated browser fixture prepared");
    }
  } catch (e) {
    fail++;
    console.error("Enhancement check failed:", e instanceof Error ? e.message : "Unknown error");
  } finally {
    if (!keep || fail > 0)
      await cleanup({ orgId: org.id, users, paths, avatarPaths, leadIds }, admin);
  }
  console.log(`Enhancement permissions: ${pass} passed, ${fail} failed`);
  return { pass, fail };
}
async function cleanup(
  f: {
    orgId: string;
    users: Array<{ id: string }>;
    paths: string[];
    avatarPaths: string[];
    leadIds: string[];
  },
  a: ReturnType<typeof createClient>,
) {
  if (f.paths.length) await a.storage.from("lead-assets").remove(f.paths);
  if (f.avatarPaths.length) await a.storage.from("profile-pictures").remove(f.avatarPaths);
  for (const table of [
    "lead_assets",
    "personal_notes",
    "attendance_sessions",
    "lead_activities",
    "lead_assignments",
    "lead_status_history",
    "lead_collaborators",
    "lead_transfer_requests",
    "tasks",
    "notifications",
    "audit_logs",
    "employee_locations",
    "territory_assignments",
    "territories",
    "leads",
    "team_memberships",
    "user_roles",
  ] as const)
    await a.from(table).delete().eq("organization_id", f.orgId);
  for (const u of f.users) await a.auth.admin.deleteUser(u.id);
  await a.from("teams").delete().eq("organization_id", f.orgId);
  await a.from("organization_settings").delete().eq("organization_id", f.orgId);
  await a.from("organizations").delete().eq("id", f.orgId);
}
if (import.meta.main) {
  if (process.argv.includes("--cleanup")) {
    const f = JSON.parse(await readFile(fixturePath, "utf8"));
    const url = requireLocalSupabase(process.env["SUPABASE_URL"]),
      key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
    if (!url || !key) throw Error("Missing cleanup credentials");
    await cleanup(f, createClient(url, key, { auth: { persistSession: false } }));
    console.log("Isolated browser data removed");
  } else {
    const { fail } = await runEnhancementChecks(process.argv.includes("--keep"));
    if (fail) process.exitCode = 1;
  }
}
