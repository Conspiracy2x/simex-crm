import { queryOptions, useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AppRole, Tables } from "@/lib/crm";

export type Me = {
  id: string;
  email: string;
  profile: Tables<"profiles">;
  role: AppRole | null;
  managedTeamIds: string[];
  isOwner: boolean;
  isAdmin: boolean;
  isManager: boolean;
  isActive: boolean;
};

async function fetchMe(): Promise<Me | null> {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (
    authError &&
    authError.name !== "AuthSessionMissingError" &&
    authError.status !== 401 &&
    authError.status !== 403
  )
    throw authError;
  const user = auth.user;
  if (!user) return null;
  const [
    { data: profile, error },
    { data: roleRow, error: roleError },
    { data: memberships, error: membershipsError },
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
    supabase.from("team_memberships").select("team_id, role").eq("user_id", user.id),
  ]);
  const failed = error ?? roleError ?? membershipsError;
  if (failed) throw failed;
  if (!profile) return null;
  const role = (roleRow?.role ?? null) as AppRole | null;
  const isActive = profile.status === "active";
  return {
    id: user.id,
    email: user.email ?? profile.email,
    profile,
    role,
    managedTeamIds:
      role === "manager"
        ? (memberships ?? []).filter((m) => m.role === "manager").map((m) => m.team_id)
        : [],
    isOwner: isActive && role === "developer",
    isAdmin: isActive && (role === "developer" || role === "admin"),
    isManager: isActive && role === "manager",
    isActive,
  };
}

export const meQueryOptions = queryOptions({
  queryKey: ["me"],
  queryFn: fetchMe,
  staleTime: 60_000,
});

export function useMe() {
  const { data } = useSuspenseQuery(meQueryOptions);
  if (!data) throw new Error("Not signed in");
  return data;
}

export function useMeMaybe() {
  return useQuery(meQueryOptions).data ?? null;
}

/** UI hint: can this user manage the given team (admins: any team). Database enforces the real rule. */
export function canManageTeam(me: Me, teamId: string | null | undefined) {
  return me.isAdmin || (!!teamId && me.managedTeamIds.includes(teamId));
}
