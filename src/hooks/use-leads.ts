import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { categoryDb } from "./use-company-categories";
import type { LeadPriority, LeadStatus, Tables } from "@/lib/crm";

export type Lead = Tables<"leads"> & {
  relationship_type?: string;
  customer_since?: string | null;
  products_of_interest?: string | null;
  company_category_id?: string | null;
  secured_value_text?: string | null;
  estimated_value_text?: string | null;
};
export type LeadFilters = {
  q?: string | undefined;
  company?: string | undefined;
  phone?: string | undefined;
  statuses?: LeadStatus[] | undefined;
  priorities?: LeadPriority[] | undefined;
  teamId?: string | undefined;
  creatorId?: string | undefined;
  ownerId?: string | undefined;
  territoryId?: string | undefined;
  createdFrom?: string | undefined;
  createdTo?: string | undefined;
  unassigned?: boolean | undefined;
  lockIn?: "locked" | "unlocked" | undefined;
};

export const LEAD_COLUMNS =
  "id, lead_number, name, company_name, company_category_id, contact_person, phone, email, address, latitude, longitude, source, status, priority, team_id, owner_id, created_by, assigned_by, assigned_at, territory_id, next_follow_up_at, lead_date, progress, progress_updated_by, progress_updated_at, description, project_type, estimated_value, boq_status, boq_notes, lost_reason, lost_notes, created_at, updated_at, organization_id, locked_in_value, locked_in_at, locked_in_by, lock_in_method, unlocked_at, secured_value_text:locked_in_value::text, estimated_value_text:estimated_value::text" as const;

const clean = (s: string) => s.replace(/[,()%*\\]/g, " ").trim();

type LeadFilterQuery<Q> = {
  or(filters: string): Q;
  ilike(column: "company_name" | "phone", pattern: string): Q;
  in(column: "status", values: readonly LeadStatus[]): Q;
  in(column: "priority", values: readonly LeadPriority[]): Q;
  eq(column: "team_id" | "owner_id" | "territory_id" | "created_by", value: string): Q;
  is(column: "owner_id" | "locked_in_value", value: null): Q;
  not(column: "locked_in_value", operator: "is", value: null): Q;
  gte(column: "created_at", value: string): Q;
  lte(column: "created_at", value: string): Q;
};

export function applyLeadFilters<Q extends LeadFilterQuery<Q>>(q: Q, f: LeadFilters): Q {
  let query = q;
  if (f.q && clean(f.q)) {
    const t = clean(f.q);
    query = query.or(
      `name.ilike.%${t}%,company_name.ilike.%${t}%,phone.ilike.%${t}%,address.ilike.%${t}%,contact_person.ilike.%${t}%,email.ilike.%${t}%`,
    );
  }
  if (f.company && clean(f.company)) query = query.ilike("company_name", `%${clean(f.company)}%`);
  if (f.phone && clean(f.phone)) query = query.ilike("phone", `%${clean(f.phone)}%`);
  if (f.statuses?.length) query = query.in("status", f.statuses);
  if (f.priorities?.length) query = query.in("priority", f.priorities);
  if (f.teamId) query = query.eq("team_id", f.teamId);
  if (f.unassigned) query = query.is("owner_id", null);
  else if (f.ownerId) query = query.eq("owner_id", f.ownerId);
  if (f.lockIn === "locked") query = query.not("locked_in_value", "is", null);
  if (f.lockIn === "unlocked") query = query.is("locked_in_value", null);
  if (f.creatorId) query = query.eq("created_by", f.creatorId);
  if (f.territoryId) query = query.eq("territory_id", f.territoryId);
  if (f.createdFrom) query = query.gte("created_at", new Date(f.createdFrom).toISOString());
  if (f.createdTo)
    query = query.lte("created_at", new Date(f.createdTo + "T23:59:59").toISOString());
  return query;
}

export function mapLeadsQueryOptions(f: LeadFilters) {
  return queryOptions({
    queryKey: ["leads", "map", f],
    refetchOnWindowFocus: "always",
    queryFn: async () => {
      const q = applyLeadFilters(
        categoryDb.from("leads").select(LEAD_COLUMNS).is("deleted_at", null),
        f,
      )
        .order("updated_at", { ascending: false })
        .limit(5000);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as Lead[];
    },
  });
}

const mapLeadSelect = () =>
  categoryDb
    .from("leads")
    .select(
      "id, lead_number, name, company_name, company_category_id, address, contact_person, phone, email, latitude, longitude, status, priority, progress, estimated_value, locked_in_value, locked_in_at, team_id, owner_id, territory_id, next_follow_up_at, created_by, created_at, updated_at, deleted_at, secured_value_text:locked_in_value::text",
    )
    .is("deleted_at", null);

export type MapLeadRow = NonNullable<Awaited<ReturnType<typeof mapLeadSelect>>["data"]>[number];

/** Fetch the same RLS-scoped lead set for map results and category availability. */
export const allMapLeadsOptions = queryOptions({
  queryKey: ["leads", "map-workspace"],
  refetchOnWindowFocus: "always",
  queryFn: async ({ signal }) => {
    const size = 500;
    const rows: MapLeadRow[] = [];
    let cursor: string | undefined;
    for (;;) {
      let query = mapLeadSelect();
      if (cursor) query = query.gt("id", cursor);
      const { data, error } = await query.order("id").limit(size).abortSignal(signal);
      if (error) throw error;
      rows.push(...data);
      if (data.length < size) break;
      cursor = data.at(-1)!.id;
    }
    return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  },
});

const RECENT_LEAD_COLUMNS = "id, name, company_name, created_at, latitude, longitude" as const;
export type RecentLead = Pick<
  Tables<"leads">,
  "id" | "name" | "company_name" | "created_at" | "latitude" | "longitude"
>;

export function recentLeadsQueryOptions(organizationId: string, viewerId: string) {
  return queryOptions({
    // RLS determines visibility. Keep the cache scoped to the viewer because access can differ.
    queryKey: ["leads", "recent-created", organizationId, viewerId],
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const { data, error, count } = await supabase
        .from("leads")
        .select(RECENT_LEAD_COLUMNS, { count: "exact" })
        .eq("organization_id", organizationId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .order("id")
        .limit(3)
        .abortSignal(signal);
      if (error) throw error;
      return { rows: data ?? [], count: count ?? 0 };
    },
  });
}

export function leadsPageQueryOptions(
  f: LeadFilters,
  page: number,
  pageSize: number,
  sort: { col: string; asc: boolean },
) {
  return queryOptions({
    queryKey: ["leads", "page", f, page, pageSize, sort] as const,
    refetchOnWindowFocus: "always",
    queryFn: async () => {
      const q = applyLeadFilters(
        categoryDb.from("leads").select(LEAD_COLUMNS, { count: "exact" }).is("deleted_at", null),
        f,
      )
        .order(sort.col, { ascending: sort.asc, nullsFirst: false })
        .order("id")
        .range(page * pageSize, page * pageSize + pageSize - 1);
      const { data, error, count } = await q;
      if (error) throw error;
      return { rows: (data ?? []) as Lead[], count: count ?? 0 };
    },
    placeholderData: (prev, previous) =>
      previous?.queryKey[2].creatorId === f.creatorId ? prev : undefined,
  });
}

export function leadQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["lead", id],
    refetchOnWindowFocus: "always",
    queryFn: async () => {
      const [{ data, error }, { data: access }] = await Promise.all([
        categoryDb.from("leads").select(LEAD_COLUMNS).eq("id", id).maybeSingle(),
        supabase.rpc("my_lead_access", { _lead_id: id }),
      ]);
      if (error) throw error;
      return { lead: data as Lead | null, access: (access as string | null) ?? null };
    },
  });
}

export function useLead(id: string | null | undefined) {
  return useQuery({ ...leadQueryOptions(id ?? ""), enabled: !!id });
}

export function useInvalidateLead() {
  const qc = useQueryClient();
  return (id?: string) => {
    const keys = [["leads"], ["tasks"], ["reports"], ["secured-projects"], ["leads-log"]];
    if (id) keys.push(["lead", id], ["lead-detail", id]);
    return Promise.all(keys.map((queryKey) => qc.invalidateQueries({ queryKey })));
  };
}

export function leadDetailQueryOptions(id: string) {
  return queryOptions({
    queryKey: ["lead-detail", id],
    queryFn: async () => {
      const [acts, tasks, hist, assigns, collabs, transfers] = await Promise.all([
        supabase
          .from("lead_activities")
          .select("*")
          .eq("lead_id", id)
          .order("occurred_at", { ascending: false })
          .limit(200),
        supabase
          .from("tasks")
          .select("*")
          .eq("lead_id", id)
          .order("due_at", { ascending: true, nullsFirst: false }),
        supabase
          .from("lead_status_history")
          .select("*")
          .eq("lead_id", id)
          .order("created_at", { ascending: false }),
        supabase
          .from("lead_assignments")
          .select("*")
          .eq("lead_id", id)
          .order("created_at", { ascending: false }),
        supabase.from("lead_collaborators").select("*").eq("lead_id", id).order("created_at"),
        supabase
          .from("lead_transfer_requests")
          .select("*")
          .eq("lead_id", id)
          .order("created_at", { ascending: false }),
      ]);
      const failedSections = [
        { name: "activity", result: acts },
        { name: "tasks", result: tasks },
        { name: "status history", result: hist },
        { name: "assignments", result: assigns },
        { name: "collaborators", result: collabs },
        { name: "transfers", result: transfers },
      ]
        .filter(({ result }) => result.error)
        .map(({ name }) => name);
      return {
        failedSections,
        activities: acts.data ?? [],
        tasks: tasks.data ?? [],
        statusHistory: hist.data ?? [],
        assignments: assigns.data ?? [],
        collaborators: collabs.data ?? [],
        transfers: transfers.data ?? [],
      };
    },
  });
}

export const territoriesQueryOptions = queryOptions({
  queryKey: ["territories"],
  queryFn: async () => {
    const { data, error } = await supabase
      .from("territories")
      .select(
        "id, name, description, team_id, assigned_to, boundary_geojson, area_sq_km, color, status, created_by, created_at, updated_at",
      )
      .order("name");
    if (error) throw error;
    return data ?? [];
  },
});
export type Territory = Awaited<
  ReturnType<NonNullable<typeof territoriesQueryOptions.queryFn>>
>[number];

export const latestLocationsQueryOptions = queryOptions({
  queryKey: ["locations", "latest"],
  refetchInterval: 30_000,
  queryFn: async () => {
    const { data, error } = await supabase.rpc("get_latest_locations");
    if (error) throw error;
    return data ?? [];
  },
});
