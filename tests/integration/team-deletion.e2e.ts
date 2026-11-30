import type { SupabaseClient } from "@supabase/supabase-js";

export async function runTeamDeletionChecks({
  privileged,
  developer,
  admin,
  manager,
  employee,
  pending,
  organizationId,
  occupiedTeamId,
  check,
}: {
  privileged: SupabaseClient;
  developer: SupabaseClient;
  admin: SupabaseClient;
  manager: SupabaseClient;
  employee: SupabaseClient;
  pending: SupabaseClient;
  organizationId: string;
  occupiedTeamId: string;
  check: (condition: boolean, message: string) => void;
}) {
  const teamIds: string[] = [];
  let foreignOrg: string | undefined;
  async function makeTeam(org = organizationId) {
    const result = await privileged
      .from("teams")
      .insert({ organization_id: org, name: `Deletion test ${crypto.randomUUID()}` })
      .select("id")
      .single();
    if (result.error || !result.data)
      throw new Error(result.error?.message ?? "Team fixture failed");
    teamIds.push(result.data.id);
    return result.data.id as string;
  }
  try {
    const empty = await makeTeam();
    check(
      (await employee.rpc("delete_team", { _team_id: empty })).error?.code === "42501",
      "employee cannot delete an empty team",
    );
    check(
      (await manager.rpc("delete_team", { _team_id: empty })).error?.code === "42501",
      "manager cannot delete teams",
    );
    check(
      (await manager.rpc("delete_team", { _team_id: occupiedTeamId })).error?.code === "42501",
      "manager cannot delete their managed team",
    );
    check(
      (await pending.rpc("delete_team", { _team_id: empty })).error?.code === "42501",
      "pending member cannot delete a team",
    );
    const direct = await admin.from("teams").delete().eq("id", empty).select("id");
    check(
      !!direct.error || direct.data?.length === 0,
      "direct team deletion cannot bypass the workflow",
    );
    check(
      (await admin.rpc("delete_team", { _team_id: occupiedTeamId })).error?.code === "23503",
      "team relationships prevent deletion",
    );
    check(
      ((await privileged.from("team_memberships").select("id").eq("team_id", occupiedTeamId)).data
        ?.length ?? 0) > 0,
      "blocked deletion retains memberships",
    );
    check(
      !(await admin.rpc("delete_team", { _team_id: empty })).error,
      "Admin can delete an empty team",
    );
    check(
      (await privileged.from("teams").select("id").eq("id", empty)).data?.length === 0,
      "deleted empty team no longer exists",
    );
    check(
      (
        await admin
          .from("audit_logs")
          .select("id")
          .eq("entity_id", empty)
          .eq("action", "team.deleted")
      ).data?.length === 1,
      "team deletion creates one audit entry",
    );
    const second = await makeTeam();
    check(
      !(await developer.rpc("delete_team", { _team_id: second })).error,
      "Developer can delete an empty team",
    );
    const org = await privileged
      .from("organizations")
      .insert({ name: `Foreign deletion fixture ${crypto.randomUUID()}` })
      .select("id")
      .single();
    if (org.error || !org.data)
      throw new Error(org.error?.message ?? "Organization fixture failed");
    foreignOrg = org.data.id;
    const foreign = await makeTeam(foreignOrg);
    check(
      (await admin.rpc("delete_team", { _team_id: foreign })).error?.code === "22023",
      "Admin cannot delete another organization's team",
    );
    check(
      (await privileged.from("teams").select("id").eq("id", foreign)).data?.length === 1,
      "cross-organization denial preserves the foreign team",
    );
  } finally {
    if (teamIds.length) {
      await privileged.from("teams").delete().in("id", teamIds);
      await privileged.from("audit_logs").delete().in("entity_id", teamIds);
    }
    if (foreignOrg) await privileged.from("organizations").delete().eq("id", foreignOrg);
  }
}
