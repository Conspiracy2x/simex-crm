import { useMe } from "@/hooks/use-me";
import { ReportingManager } from "@/components/crm/reporting-manager";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { LeadHeading } from "@/components/crm/lead-heading";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, MapPin } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody } from "@/components/crm/app-shell";
import {
  ErrorState,
  KV,
  Loading,
  RoleBadge,
  Section,
  StatusBadge,
  TimeAgo,
  fmtDate,
} from "@/components/crm/common";
import { MemberActionsMenu } from "@/components/crm/member-actions";
import { PersonAvatar } from "@/components/crm/person-avatar";
import { Badge } from "@/components/ui/badge";
import { usePeople, useMemberships, useTeamsMap, personName } from "@/hooks/use-directory";
import { useMemberStats } from "@/hooks/use-member-stats";
import { latestLocationsQueryOptions, territoriesQueryOptions } from "@/hooks/use-leads";
import { useOrgSettings } from "@/hooks/use-directory";
import { ACCOUNT_STATUS_LABEL, ACTIVITY_LABEL, initials, leadCode } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/employees/$userId")({
  head: () => ({
    meta: [
      { title: "Employee · SIMEX CRM" },
      { name: "description", content: "Employee profile, leads, territories and activity." },
      { property: "og:title", content: "Employee · SIMEX CRM" },
      { property: "og:description", content: "Employee profile, leads, territories and activity." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EmployeePage,
});

function EmployeePage() {
  const { userId } = Route.useParams();
  const roster = useMapReporting();
  const me = useMe();
  const allowed = me.isAdmin || (roster.data?.some((member) => member.id === userId) ?? false);

  const { data: people = [], isLoading } = usePeople();
  const { data: memberships = [] } = useMemberships();
  const teams = useTeamsMap();
  const stats = useMemberStats();
  const { data: org } = useOrgSettings();
  const { data: territories = [] } = useQuery(territoriesQueryOptions);
  const { data: locs = [] } = useQuery(latestLocationsQueryOptions);
  const p = people.find((x) => x.id === userId);
  const leads = useQuery({
    queryKey: ["leads", "owner", userId],
    enabled: allowed,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select("id, lead_number, name, status, company_name")
        .eq("owner_id", userId)
        .is("deleted_at", null)
        .order("updated_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });
  const acts = useQuery({
    queryKey: ["activities", "user", userId],
    enabled: allowed,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lead_activities")
        .select("*")
        .eq("user_id", userId)
        .order("occurred_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });
  if (isLoading || (!me.isAdmin && roster.isPending)) return <Loading />;
  if (!p || !allowed)
    return (
      <PageBody>
        <ErrorState error={{ message: "Employee not found or not visible to you" }} />
      </PageBody>
    );
  const managers = memberships
    .filter((m) => m.team_id === p.primary_team_id && m.role === "manager" && m.user_id !== p.id)
    .map((m) => people.find((x) => x.id === m.user_id));
  const managed = memberships
    .filter((m) => m.user_id === p.id && m.role === "manager")
    .map((m) => teams.get(m.team_id)?.name)
    .filter(Boolean);
  const loc = locs.find((l) => l.user_id === p.id);
  const stale = loc
    ? Date.now() - new Date(loc.recorded_at).getTime() >
      (org?.settings?.location_stale_minutes ?? 15) * 60_000
    : false;
  const s = stats.data?.get(p.id);

  return (
    <PageBody className="mx-auto max-w-5xl space-y-6">
      {p.role === "employee" && <ReportingManager employee={userId} />}
      <Link
        to="/employees"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronLeft className="size-4" /> Employees
      </Link>
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 border-b pb-5 sm:items-center sm:gap-4">
        <PersonAvatar person={p} className="size-12 shrink-0 sm:size-16" />
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">{personName(p)}</h1>
          <p className="text-sm text-muted-foreground">
            {p.email}
            {p.phone ? ` · ${p.phone}` : ""}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <RoleBadge role={p.role} />
            <Badge variant={p.status === "active" ? "secondary" : "destructive"}>
              {ACCOUNT_STATUS_LABEL[p.status]}
            </Badge>
          </div>
        </div>
        <MemberActionsMenu person={p} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Open leads", s?.open_leads ?? 0],
          ["Won leads", s?.won_leads ?? 0],
          ["Open tasks", s?.open_tasks ?? 0],
          ["Overdue tasks", s?.overdue_tasks ?? 0],
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-xl border bg-card p-4">
            <p className="text-xs text-muted-foreground">{k}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{v}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <Section title="Profile">
            <dl>
              <KV label="Designation">{p.job_title || "—"}</KV>
              <KV label="Gender">{p.gender?.replaceAll("_", " ") || "—"}</KV>
              <KV label="Primary team">{teams.get(p.primary_team_id ?? "")?.name ?? "—"}</KV>
              <KV label="Manager">
                {managers.length ? managers.map((m) => personName(m)).join(", ") : "—"}
              </KV>
              {managed.length > 0 && <KV label="Manages">{managed.join(", ")}</KV>}
              <KV label="Joined">{fmtDate(p.approved_at ?? p.created_at)}</KV>
              <KV label="Last active">
                <TimeAgo date={p.last_active_at} />
              </KV>
              <KV label="Territories">
                {territories
                  .filter((t) => t.assigned_to === p.id)
                  .map((t) => t.name)
                  .join(", ") || "—"}
              </KV>
            </dl>
          </Section>
          <Section title="Location">
            {loc ? (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <MapPin className="size-4 text-primary" />{" "}
                <span className="font-mono text-xs">
                  {loc.latitude.toFixed(5)}, {loc.longitude.toFixed(5)}
                </span>
                · <TimeAgo date={loc.recorded_at} />{" "}
                {stale && <Badge variant="outline">Stale</Badge>}{" "}
                {!loc.is_sharing && <Badge variant="outline">Sharing off</Badge>}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                No recent location, or you can't see it.
              </p>
            )}
          </Section>
        </div>
        <div className="space-y-6">
          <Section title={`Owned leads (${leads.data?.length ?? 0})`}>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {(leads.data ?? []).map((l) => (
                <Link
                  key={l.id}
                  to="/leads/$leadId"
                  params={{ leadId: l.id }}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
                >
                  <span className="min-w-0">
                    <LeadHeading lead={l} />
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {leadCode(l.lead_number)}
                    </span>
                  </span>
                  <StatusBadge status={l.status} className="text-[11px]" />
                </Link>
              ))}
              {leads.data?.length === 0 && (
                <p className="text-sm text-muted-foreground">No leads.</p>
              )}
            </div>
          </Section>
          <Section title="Recent activity">
            {(acts.data ?? []).map((a) => (
              <p key={a.id} className="text-sm">
                <span className="font-medium">{ACTIVITY_LABEL[a.type]}</span> · {a.description}{" "}
                <span className="text-xs text-muted-foreground">
                  · {fmtDate(a.occurred_at, true)}
                </span>
              </p>
            ))}
            {acts.data?.length === 0 && (
              <p className="text-sm text-muted-foreground">No activity yet.</p>
            )}
          </Section>
        </div>
      </div>
    </PageBody>
  );
}
