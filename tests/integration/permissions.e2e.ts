/**
 * End-to-end permission test against a real Supabase project.
 * Creates temporary users (owner, admin, manager, 3 employees, 2 pending), exercises RLS and
 * workflow functions, then deletes everything it created.
 *
 * Run: SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_PUBLISHABLE_KEY=... bun tests/integration/permissions.e2e.ts
 * Never run it with production credentials you are not allowed to write test data into.
 */
import { requireLocalSupabase } from "./local-target";
import { runEnhancementChecks } from "./enhancements.e2e";
import { runTeamDeletionChecks } from "./team-deletion.e2e";
import { runCommunicationChecks } from "./communications.e2e";
import { runManagedCommunicationChecks } from "./managed-communications.e2e";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
const URL = requireLocalSupabase(process.env.SUPABASE_URL),
  SR = process.env.SUPABASE_SERVICE_ROLE_KEY!,
  PK = process.env.SUPABASE_PUBLISHABLE_KEY!;
const admin = createClient(URL, SR, { auth: { persistSession: false } });
const tag = "simex-e2e-" + Date.now().toString(36);
const PW = "Test-pass-" + Math.random().toString(36).slice(2, 10) + "A1!";
let pass = 0,
  fail = 0;
const ok = (c: boolean, m: string) => {
  if (c) {
    pass++;
    console.log("  ✓", m);
  } else {
    fail++;
    console.log("  ✗", m);
  }
};
const ids: string[] = [];

async function mkUser(name: string, confirm = true) {
  const email = `${tag}-${name}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PW,
    email_confirm: confirm,
    user_metadata: { full_name: `${name} (${tag})` },
  });
  if (error) throw error;
  ids.push(data.user.id);
  return { id: data.user.id, email };
}
async function client(email: string) {
  const c = createClient(URL, PK, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: PW });
  if (error) throw error;
  return c;
}

const leadIds: string[] = [];
let testSale = "",
  testCategory = "";
let teamNorth = "",
  hq = "",
  terrId = "",
  otherTerrId = "";
try {
  const owner = await mkUser("owner"),
    adm = await mkUser("admin"),
    mgr = await mkUser("manager"),
    e1 = await mkUser("emp1"),
    e2 = await mkUser("emp2"),
    e3 = await mkUser("emp3"),
    pend = await mkUser("pending"),
    unv = await mkUser("unverified", false);
  const { data: prof } = await admin
    .from("profiles")
    .select("id,status,organization_id")
    .in("id", [owner.id, unv.id]);
  ok(
    prof?.find((p) => p.id === owner.id)?.status === "pending_approval",
    "confirmed signup → pending_approval",
  );
  ok(
    prof?.find((p) => p.id === unv.id)?.status === "pending_verification",
    "unconfirmed signup → pending_verification",
  );
  const org = prof![0]!.organization_id;
  hq = (
    await admin
      .from("teams")
      .select("id")
      .eq("organization_id", org)
      .eq("name", "Head Office")
      .single()
  ).data!.id;
  // bootstrap owner (equivalent of docs/BOOTSTRAP_OWNER.md SQL)
  await admin
    .from("profiles")
    .update({ status: "active", approved_at: new Date().toISOString() })
    .eq("id", owner.id);
  await admin
    .from("user_roles")
    .insert({ user_id: owner.id, organization_id: org, role: "developer" });
  await admin.from("team_memberships").insert({
    organization_id: org,
    team_id: hq,
    user_id: owner.id,
    role: "member",
    is_primary: true,
  });

  const O = await client(owner.email);
  const t = await O.from("teams")
    .insert({ name: `North ${tag}`, organization_id: org })
    .select("id")
    .single();
  ok(!t.error, "owner creates a team");
  teamNorth = t.data!.id;
  for (const [u, role, team] of [
    [adm, "admin", hq],
    [mgr, "manager", teamNorth],
    [e1, "employee", teamNorth],
    [e2, "employee", teamNorth],
    [e3, "employee", hq],
  ] as const) {
    const r = await O.rpc("approve_member", { _user_id: u.id, _role: role, _team_id: team });
    ok(!r.error, `owner approves ${role} ${r.error?.message ?? ""}`);
  }
  const P = await client(pend.email);
  ok(
    (await P.from("profiles").select("id")).data?.length === 1,
    "pending user sees only own profile",
  );
  ok((await P.from("teams").select("id")).data?.length === 0, "pending user cannot read teams");
  ok(
    !!(await P.from("leads").insert({ name: "x", organization_id: org })).error,
    "pending user cannot create leads",
  );
  const selfApprove = await P.rpc("approve_member", {
    _user_id: pend.id,
    _role: "developer",
    _team_id: hq,
  });
  ok(!!selfApprove.error, "pending user cannot approve self");

  const A = await client(adm.email),
    M = await client(mgr.email),
    E1 = await client(e1.email),
    E2 = await client(e2.email),
    E3 = await client(e3.email);
  ok(
    !!(await A.rpc("set_member_role", { _user_id: owner.id, _role: "employee" })).error,
    "admin cannot demote the owner",
  );
  ok(
    !!(await E1.rpc("approve_member", { _user_id: pend.id, _role: "employee", _team_id: hq }))
      .error,
    "employee cannot approve registrations",
  );
  const roleHack = await E1.from("user_roles")
    .update({ role: "developer" })
    .eq("user_id", e1.id)
    .select();
  ok(!!roleHack.error || (roleHack.data ?? []).length === 0, "employee cannot change own role");
  ok(
    !!(await E1.from("profiles").update({ status: "active", primary_team_id: hq }).eq("id", e1.id))
      .error,
    "employee cannot change own status/team",
  );

  // Lead creation & creator access
  const l1 = await E1.from("leads")
    .insert({
      name: `[TEST] Tower ${tag}`,
      phone: "+880 1711-000001",
      latitude: 23.8,
      longitude: 90.41,
      organization_id: org,
      status: "won",
      owner_id: e1.id,
      created_by: e2.id,
    } as never)
    .select("id,status,owner_id,created_by,team_id")
    .single();
  ok(
    !l1.error &&
      l1.data!.status === "new" &&
      l1.data!.owner_id === null &&
      l1.data!.created_by === e1.id &&
      l1.data!.team_id === teamNorth,
    "new lead forced to New, unassigned, and attributed to the signed-in creator and their team",
  );
  const lead = l1.data!.id;
  leadIds.push(lead);
  ok(
    (await E2.from("leads").select("id").eq("id", lead)).data?.length === 0,
    "other employee cannot see unassigned lead",
  );
  ok(
    (await M.from("leads").select("id").eq("id", lead)).data?.length === 1,
    "team manager sees team lead",
  );
  ok(
    (await E3.from("leads").select("id").eq("id", lead)).data?.length === 0,
    "other-team employee cannot see lead",
  );
  ok(
    !!(await E1.from("leads").update({ status: "won" }).eq("id", lead)).error,
    "direct status edit is blocked",
  );
  ok(
    !!(await E1.rpc("transfer_lead", { _lead_id: lead, _new_owner_id: e1.id })).error,
    "employee cannot assign",
  );
  const dup = await E2.rpc("find_lead_duplicates", { _phone: "8801711000001", _email: "" });
  ok(
    (dup.data ?? []).length === 1 &&
      dup.data![0]!.accessible === false &&
      dup.data![0]!.id === null,
    "duplicate phone detected without revealing details",
  );

  const peerProfile = await E1.from("profiles").select("id").eq("id", e2.id);
  ok(
    !peerProfile.error && peerProfile.data.length === 0,
    "employee cannot read peer profile metadata",
  );
  const managedProfiles = await M.from("profiles").select("id").eq("id", e2.id);
  ok(
    !managedProfiles.error && managedProfiles.data.length === 1,
    "manager can read a report's profile",
  );

  // Assignment
  ok(
    !(await M.rpc("transfer_lead", { _lead_id: lead, _new_owner_id: e2.id })).error,
    "manager assigns within team",
  );
  ok(
    (await E2.from("leads").select("id").eq("id", lead)).data?.length === 1,
    "new owner sees lead",
  );
  ok(
    (await E1.from("leads").select("id").eq("id", lead)).data?.length === 0,
    "creator loses access after assignment",
  );
  ok(
    !!(await M.rpc("transfer_lead", { _lead_id: lead, _new_owner_id: e1.id })).error,
    "transfer without reason rejected",
  );

  // Collaboration
  ok(
    !(await M.rpc("add_lead_collaborator", { _lead_id: lead, _user_id: e1.id, _role: "viewer" }))
      .error,
    "manager adds viewer collaborator",
  );
  ok(
    (await E1.from("leads").select("id").eq("id", lead)).data?.length === 1,
    "collaborator regains read access",
  );
  const salesCategory = await M.rpc("crm_configure_category", {
    _id: null,
    _data: { name: tag, units: ["Piece"] },
  });
  if (salesCategory.error) throw salesCategory.error;
  testCategory = salesCategory.data;
  const manualSale = await E2.rpc("crm_save_simple_sale", {
    _id: null,
    _data: { lead_id: lead, sales_date: "2026-11-01", request_id: crypto.randomUUID() },
    _items: [
      {
        category_id: testCategory,
        product_name: "Permission fixture",
        quantity: "1",
        unit: "Piece",
        value: "15.75",
      },
    ],
    _action: "submit",
  });
  if (manualSale.error) throw manualSale.error;
  testSale = manualSale.data;
  const visibleSale = await E1.rpc("crm_sales_feed", { _filters: { id: testSale } });
  ok(visibleSale.data?.count === 1, "collaborator sees sale recorded by another employee");
  const inaccessibleSale = await E3.rpc("crm_sales_feed", { _filters: { id: testSale } });
  ok(inaccessibleSale.data?.count === 0, "inaccessible customer sales are excluded");
  ok(
    !!(await E1.rpc("crm_transition_sale", { _id: testSale, _action: "confirm" })).error,
    "sale visibility does not grant approval",
  );
  ok(
    !!(await E1.rpc("crm_company_sales_periods")).error,
    "employee cannot read company sales totals",
  );
  ok(
    !(await M.rpc("crm_transition_sale", { _id: testSale, _action: "confirm" })).error,
    "in-scope manager approves sale",
  );
  const viewEdit = await E1.from("leads").update({ description: "hack" }).eq("id", lead).select();
  ok((viewEdit.data ?? []).length === 0, "viewer cannot edit");
  ok(
    !!(
      await E1.from("lead_activities").insert({
        lead_id: lead,
        type: "note",
        description: "x",
        organization_id: org,
        user_id: e1.id,
      })
    ).error,
    "viewer cannot add activity",
  );
  await M.rpc("add_lead_collaborator", { _lead_id: lead, _user_id: e1.id, _role: "contributor" });
  ok(
    !(
      await E1.from("lead_activities").insert({
        lead_id: lead,
        type: "call",
        description: "Called client",
        organization_id: org,
        user_id: e1.id,
      })
    ).error,
    "contributor adds activity",
  );
  ok(
    !!(await M.rpc("add_lead_collaborator", { _lead_id: lead, _user_id: e3.id, _role: "viewer" }))
      .error,
    "cross-team collaborator blocked",
  );
  ok(
    !!(await E1.from("lead_activities")
      .update({ description: "rewrite" })
      .eq("lead_id", lead)
      .select()
      .then((r) => (r.data?.length ? null : (r.error ?? { blocked: true })))),
    "activities cannot be rewritten",
  );

  // Cross-team transfer
  ok(
    !!(await M.rpc("transfer_lead", { _lead_id: lead, _new_owner_id: e3.id, _reason: "workload" }))
      .error,
    "manager cannot cross-team transfer directly",
  );
  const req = await E2.rpc("request_lead_transfer", {
    _lead_id: lead,
    _to_owner_id: e3.id,
    _reason: "territory_reassignment",
  });
  ok(!req.error, "employee requests cross-team transfer " + (req.error?.message ?? ""));
  ok(
    !!(await M.rpc("review_lead_transfer", { _request_id: req.data!, _approve: true })).error,
    "manager cannot approve cross-team",
  );
  ok(
    !!(await E2.rpc("review_lead_transfer", { _request_id: req.data!, _approve: true })).error,
    "employee cannot approve",
  );
  ok(
    !(await A.rpc("review_lead_transfer", { _request_id: req.data!, _approve: true })).error,
    "admin approves cross-team",
  );
  const after = (await admin.from("leads").select("owner_id,team_id").eq("id", lead).single())
    .data!;
  ok(after.owner_id === e3.id && after.team_id === hq, "owner and owning team updated");
  ok(
    (await E1.from("leads").select("id").eq("id", lead)).data?.length === 0,
    "previous-team collaborator access revoked",
  );
  ok(
    (await M.from("leads").select("id").eq("id", lead)).data?.length === 0,
    "previous manager loses access",
  );
  const hist = await admin.from("lead_assignments").select("kind").eq("lead_id", lead);
  ok(
    hist.data?.length === 2 && hist.data.some((h) => h.kind === "cross_team_transfer"),
    "assignment history preserved",
  );

  // Status workflow
  ok(
    !!(await E3.rpc("change_lead_status", { _lead_id: lead, _status: "lost" })).error,
    "Lost requires a reason",
  );
  ok(
    !(
      await E3.rpc("change_lead_status", { _lead_id: lead, _status: "lost", _lost_reason: "price" })
    ).error,
    "Lost with reason",
  );
  ok(
    !!(await E3.rpc("change_lead_status", { _lead_id: lead, _status: "qualified" })).error,
    "employee cannot reopen Lost",
  );
  ok(
    !(await A.rpc("change_lead_status", { _lead_id: lead, _status: "qualified" })).error,
    "admin reopens",
  );
  ok(
    !!(await E3.rpc("change_lead_status", { _lead_id: lead, _status: "on_hold" })).error,
    "On Hold requires follow-up date",
  );
  const d1 = new Date(Date.now() + 3 * 86400e3).toISOString(),
    d2 = new Date(Date.now() + 6 * 86400e3).toISOString();
  ok(
    !(await E3.rpc("change_lead_status", { _lead_id: lead, _status: "on_hold", _follow_up_at: d1 }))
      .error,
    "On Hold with date",
  );
  ok(
    !(await E3.from("leads").update({ next_follow_up_at: d2 }).eq("id", lead)).error,
    "owner changes follow-up date",
  );
  let rem =
    (
      await admin
        .from("tasks")
        .select("id,due_at,status,assigned_to")
        .eq("lead_id", lead)
        .eq("kind", "on_hold_reminder")
    ).data ?? [];
  ok(
    rem.length === 1 &&
      new Date(rem[0]!.due_at!).toISOString() === d2 &&
      rem[0]!.assigned_to === e3.id,
    "single reminder task follows the new date",
  );
  ok(
    !(
      await E3.rpc("change_lead_status", {
        _lead_id: lead,
        _status: "site_visit_scheduled",
        _follow_up_at: d1,
      })
    ).error,
    "schedule site visit",
  );
  rem =
    (await admin.from("tasks").select("status").eq("lead_id", lead).eq("kind", "on_hold_reminder"))
      .data ?? [];
  ok(rem.length === 1 && rem[0]!.status === "cancelled", "reminder cancelled when leaving On Hold");
  const sv =
    (
      await admin
        .from("tasks")
        .select("id,assigned_to")
        .eq("lead_id", lead)
        .eq("kind", "site_visit")
    ).data ?? [];
  ok(sv.length === 1 && sv[0]!.assigned_to === e3.id, "site visit task created for owner");
  const sh =
    (await admin.from("lead_status_history").select("to_status").eq("lead_id", lead)).data ?? [];
  ok(sh.length === 5, `status history recorded (${sh.length})`);

  // Territories
  const poly = {
    type: "Polygon",
    coordinates: [
      [
        [90.3, 23.7],
        [90.6, 23.7],
        [90.6, 23.95],
        [90.3, 23.95],
        [90.3, 23.7],
      ],
    ],
  };
  const tr = await M.rpc("save_territory", {
    _id: null as never,
    _name: `Zone ${tag}`,
    _description: "",
    _team_id: teamNorth,
    _assigned_to: null as never,
    _color: "#2563eb",
    _status: "active",
    _geojson: poly,
  });
  ok(!tr.error, "manager saves territory " + (tr.error?.message ?? ""));
  terrId = tr.data!;
  ok(
    !!(
      await M.rpc("save_territory", {
        _id: null as never,
        _name: "x",
        _description: "",
        _team_id: hq,
        _assigned_to: null as never,
        _color: "#2563eb",
        _status: "active",
        _geojson: poly,
      })
    ).error,
    "manager cannot create territory for another team",
  );
  const l2 = await E1.from("leads")
    .insert({
      name: `[TEST] Inside ${tag}`,
      latitude: 23.8,
      longitude: 90.45,
      organization_id: org,
    })
    .select("id,territory_id")
    .single();
  leadIds.push(l2.data!.id);
  ok(l2.data!.territory_id === terrId, "lead inside polygon gets territory (PostGIS)");
  const ov = await M.rpc("check_territory_overlaps", { _geojson: poly });
  ok(
    (ov.data ?? []).some((o) => o.id === terrId),
    "overlap detection finds the existing territory",
  );
  await M.rpc("save_territory", {
    _id: terrId,
    _name: `Zone ${tag}`,
    _description: "",
    _team_id: teamNorth,
    _assigned_to: e2.id,
    _color: "#16a34a",
    _status: "active",
    _geojson: poly,
  });
  const l2b = (await admin.from("leads").select("owner_id").eq("id", l2.data!.id).single()).data!;
  ok(l2b.owner_id === null, "territory reassignment does not change lead ownership");

  // Overlap lookups must not disclose another team's geometry or name.
  const otherTerr = await O.rpc("save_territory", {
    _id: null as never,
    _name: `Private HQ ${tag}`,
    _description: "",
    _team_id: hq,
    _assigned_to: null as never,
    _color: "#2563eb",
    _status: "active",
    _geojson: poly,
  });
  if (otherTerr.error || !otherTerr.data)
    throw new Error("Could not create cross-team territory fixture");
  otherTerrId = otherTerr.data;
  const scopedOverlap = await M.rpc("check_territory_overlaps", { _geojson: poly });
  ok(
    !scopedOverlap.error &&
      (scopedOverlap.data ?? []).some((t) => t.id === terrId) &&
      !(scopedOverlap.data ?? []).some((t) => t.id === otherTerrId),
    "manager overlap check only includes managed-team territories",
  );
  const adminOverlap = await A.rpc("check_territory_overlaps", { _geojson: poly });
  ok(
    !adminOverlap.error && (adminOverlap.data ?? []).some((t) => t.id === otherTerrId),
    "admin overlap check retains organization-wide scope",
  );
  ok(
    !!(await E1.rpc("check_territory_overlaps", { _geojson: poly })).error,
    "employee cannot probe territory overlaps",
  );

  // Locations
  ok(
    !!(
      await E1.from("employee_locations").insert({
        latitude: 23.8,
        longitude: 90.4,
        organization_id: org,
        user_id: e1.id,
      })
    ).error,
    "no location without sharing on",
  );
  const locationClient = E1 as unknown as import("@supabase/supabase-js").SupabaseClient;
  const developerClient = O as unknown as import("@supabase/supabase-js").SupabaseClient;
  const setupSchedule = await developerClient.rpc("crm_set_tracking_settings", {
    _data: {
      working_days: [0, 1, 2, 3, 4, 5, 6],
      starts_at: "00:00",
      ends_at: "23:59:59.999999",
      moving_seconds: 30,
      stationary_seconds: 180,
      idle_seconds: 300,
      stop_minutes: 5,
      customer_radius_m: 100,
    },
  });
  ok(!setupSchedule.error, "developer can set the fixture tracking schedule");
  await E1.from("profiles").update({ location_sharing: true }).eq("id", e1.id);
  ok(
    !!(
      await E1.from("employee_locations").insert({
        latitude: 23.8,
        longitude: 90.4,
        organization_id: org,
        user_id: e1.id,
      })
    ).error,
    "consent does not permit bypassing the checked GPS RPC",
  );
  const recorded = await locationClient.rpc("crm_record_location", {
    _lat: 23.8,
    _lng: 90.4,
    _accuracy: 12,
    _observed: new Date().toISOString(),
  });
  ok(
    !recorded.error && recorded.data === "recorded",
    "active employee records a permitted location through the RPC",
  );
  ok(
    !!(await E2.from("profiles")
      .update({ location_sharing: true })
      .eq("id", e1.id)
      .select()
      .then((r) => (r.data?.length ? null : { blocked: true }))),
    "cannot toggle someone else's sharing",
  );
  ok(
    (await E2.from("employee_locations").select("id").eq("user_id", e1.id)).data?.length === 0,
    "teammate cannot see location",
  );
  ok(
    (await E3.from("employee_locations").select("id").eq("user_id", e1.id)).data?.length === 0,
    "other-team employee cannot see location",
  );
  ok(
    (await M.from("employee_locations").select("id").eq("user_id", e1.id)).data?.length === 1,
    "team manager sees location",
  );
  ok(
    (await A.rpc("get_latest_locations")).data?.some((l) => l.user_id === e1.id) === true,
    "admin sees latest location",
  );

  // Revoking sharing immediately removes both direct and recent-location access.
  const revoke = await E1.from("profiles").update({ location_sharing: false }).eq("id", e1.id);
  if (revoke.error) throw revoke.error;
  const revokedManagerRows = await M.from("employee_locations").select("id").eq("user_id", e1.id);
  ok(
    !revokedManagerRows.error && revokedManagerRows.data?.length === 0,
    "manager cannot read recorded coordinates after sharing stops",
  );
  const revokedAdminRows = await A.from("employee_locations").select("id").eq("user_id", e1.id);
  ok(
    !revokedAdminRows.error && revokedAdminRows.data?.length === 0,
    "admin cannot read recorded coordinates after sharing stops",
  );
  const revokedLatest = await M.rpc("get_latest_locations");
  ok(
    !revokedLatest.error && !(revokedLatest.data ?? []).some((l) => l.user_id === e1.id),
    "manager latest-location lookup hides revoked sharing",
  );
  const ownHistory = await E1.from("employee_locations").select("id").eq("user_id", e1.id);
  ok(
    !ownHistory.error && (ownHistory.data?.length ?? 0) > 0,
    "employee retains their personal history after sharing stops",
  );
  const ownLatest = await E1.rpc("get_latest_locations");
  ok(
    !ownLatest.error && !(ownLatest.data ?? []).some((l) => l.user_id === e1.id),
    "a revoked sample is not displayed as live to its owner",
  );

  // Notifications & audit
  const n = await E2.from("notifications").select("id,type,read_at").eq("type", "lead_assigned");
  ok((n.data ?? []).length >= 1, "assignment notification created");
  ok(
    !(
      await E2.from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", n.data![0]!.id)
    ).error,
    "mark notification read",
  );
  ok(
    !!(await E2.from("notifications").update({ title: "hack" }).eq("id", n.data![0]!.id)).error,
    "notification content cannot be edited",
  );
  ok(
    (await E1.from("audit_logs").select("id")).data?.length === 0,
    "employee cannot read audit logs",
  );
  ok(
    ((await A.from("audit_logs").select("id").eq("entity_id", lead)).data ?? []).length > 3,
    "admin reads lead audit trail",
  );
  const del = await A.from("audit_logs").delete().eq("entity_id", lead).select();
  ok(!!del.error || (del.data ?? []).length === 0, "audit logs cannot be deleted");

  // Reports scope
  await runTeamDeletionChecks({
    privileged: admin,
    developer: O,
    admin: A,
    manager: M,
    employee: E1,
    pending: P,
    organizationId: org,
    occupiedTeamId: teamNorth,
    check: ok,
  });
  const workspace = await O.rpc("comm_workspace_access");
  if (workspace.error?.code === "PGRST202" || workspace.error?.code === "42883") {
    await runCommunicationChecks({
      privileged: admin,
      admin: A,
      manager: M,
      emp1: E1,
      emp2: E2,
      emp3: E3,
      emp1Id: e1.id,
      emp2Id: e2.id,
      organizationId: org,
      tag,
      check: ok,
    });
  } else {
    if (workspace.error) throw workspace.error;
    await runManagedCommunicationChecks({
      privileged: admin,
      developer: O,
      admin: A,
      emp1: E1,
      emp2: E2,
      emp1Id: e1.id,
      emp2Id: e2.id,
      organizationId: org,
      tag,
      check: ok,
    });
  }
  const rE = (await E1.rpc("get_report_summary", {})).data as { total: number };
  const rA = (await A.rpc("get_report_summary", {})).data as { total: number };
  ok(rE.total === 1 && rA.total >= 2, `report scope: employee ${rE.total}, admin ${rA.total}`);
  const enhancements = await runEnhancementChecks();
  pass += enhancements.pass;
  fail += enhancements.fail;
} catch (e) {
  fail++;
  console.error("CRASH", e);
} finally {
  // cleanup test data
  if (testSale) await admin.from("crm_sales_orders").delete().eq("id", testSale);
  if (testCategory) await admin.from("crm_product_categories").delete().eq("id", testCategory);
  if (leadIds.length) await admin.from("leads").delete().in("id", leadIds);
  if (terrId) await admin.from("territories").delete().eq("id", terrId);
  if (otherTerrId) await admin.from("territories").delete().eq("id", otherTerrId);
  await admin.from("audit_logs").delete().in("actor_id", ids);
  await admin
    .from("audit_logs")
    .delete()
    .in("entity_id", [...ids, ...leadIds, teamNorth, terrId, otherTerrId].filter(Boolean));
  for (const id of ids) await admin.auth.admin.deleteUser(id);
  if (teamNorth) await admin.from("teams").delete().eq("id", teamNorth);
  console.log(`\n${pass} passed, ${fail} failed`);
}

if (fail > 0) process.exitCode = 1;
