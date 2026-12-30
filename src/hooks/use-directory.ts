import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AppRole, Tables } from "@/lib/crm";

export type Person = Tables<"profiles"> & {
  role: AppRole | null;
  preferred_display_name?: string | null;
};

export const peopleQueryOptions = queryOptions({
  queryKey: ["people"],
  staleTime: 60_000,
  queryFn: async (): Promise<Person[]> => {
    const [{ data: profiles, error }, { data: roles, error: e2 }] = await Promise.all([
      supabase.from("profiles").select("*").order("full_name"),
      supabase.from("user_roles").select("user_id, role"),
    ]);
    if (error) throw error;
    if (e2) throw e2;
    const map = new Map((roles ?? []).map((r) => [r.user_id, r.role as AppRole]));
    return (profiles ?? []).map((p) => ({ ...p, role: map.get(p.id) ?? null }));
  },
});

export const teamsQueryOptions = queryOptions({
  queryKey: ["teams"],
  staleTime: 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.from("teams").select("*").order("name");
    if (error) throw error;
    return data ?? [];
  },
});

export const membershipsQueryOptions = queryOptions({
  queryKey: ["memberships"],
  staleTime: 60_000,
  queryFn: async () => {
    const { data, error } = await supabase.from("team_memberships").select("*");
    if (error) throw error;
    return data ?? [];
  },
});

export const orgSettingsQueryOptions = queryOptions({
  queryKey: ["org-settings"],
  staleTime: 5 * 60_000,
  queryFn: async () => {
    const [{ data: org, error }, { data: settings, error: e2 }] = await Promise.all([
      supabase.from("organizations").select("*").maybeSingle(),
      supabase.from("organization_settings").select("*").maybeSingle(),
    ]);
    if (error) throw error;
    if (e2) throw e2;
    return { org, settings };
  },
});

export function usePeople() {
  return useQuery(peopleQueryOptions);
}
export function useTeams() {
  return useQuery(teamsQueryOptions);
}
export function useMemberships() {
  return useQuery(membershipsQueryOptions);
}
export function useOrgSettings() {
  return useQuery(orgSettingsQueryOptions);
}

export function personName(
  p: { full_name?: string | null; email?: string | null } | null | undefined,
) {
  if (!p) return "—";
  return p.full_name?.trim() || p.email || "—";
}

export function usePeopleMap() {
  const { data } = usePeople();
  return new Map((data ?? []).map((p) => [p.id, p]));
}
export function useTeamsMap() {
  const { data } = useTeams();
  return new Map((data ?? []).map((t) => [t.id, t]));
}
