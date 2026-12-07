import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  ClipboardPenLine,
  FileClock,
  Lock,
  Mail,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { ErrorState, Loading } from "@/components/crm/common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe } from "@/hooks/use-me";
import { personName, usePeople, useTeams } from "@/hooks/use-directory";
import { fetchLeadsLog, useLeadsLogRealtime, type LogArgs } from "@/hooks/use-leads-log";
import { serializeSafeCsv } from "@/lib/csv";
import {
  activityField,
  activityTitle,
  activityValue,
  leadsLogCategories,
  logDate,
  logTime,
  type LeadLogEntry,
} from "@/lib/leads-log";

export const Route = createFileRoute("/_authenticated/_app/leads-log")({
  head: () => ({ meta: [{ title: "Leads Log · SIMEX CRM" }] }),
  component: LeadsLog,
});

const periods = {
  today: "Today",
  yesterday: "Yesterday",
  week: "Last 7 days",
  month30: "Last 30 days",
  month: "This month",
  custom: "Custom range",
  all: "All time",
} as const;
const initial = {
  period: "week",
  from: "",
  to: "",
  actor: "",
  category: "",
  team: "",
  source: "",
  search: "",
  lead: "",
  order: "newest",
};
type Filters = typeof initial;
const iconForCategory = {
  created: CirclePlus,
  lifecycle: Trash2,
  lock_in: Lock,
  communication: Mail,
  follow_up: CalendarDays,
  progress: Activity,
} as const;
const PAGE_SIZE = 40;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Choice({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <Field label={label}>
      <select
        aria-label={label}
        className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    </Field>
  );
}

function LeadsLog() {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const { data: teams = [] } = useTeams();
  const [filters, setFilters] = useState(initial);
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const search = useDeferredValue(filters.search.trim());
  const leadSearch = useDeferredValue(filters.lead.trim());
  useLeadsLogRealtime(me.profile.organization_id);
  const ready =
    filters.period !== "custom" || (!!filters.from && !!filters.to && filters.from <= filters.to);
  const args: LogArgs = {
    _period: filters.period,
    _oldest: filters.order === "oldest",
    _search: search,
    _lead_search: leadSearch,
    ...(filters.actor ? { _actor: filters.actor } : {}),
    ...(filters.category ? { _category: filters.category } : {}),
    ...(filters.team ? { _team: filters.team } : {}),
    ...(filters.source ? { _source: filters.source } : {}),
    ...(filters.period === "custom" ? { _from: filters.from, _to: filters.to } : {}),
  };
  const query = useQuery({
    queryKey: ["leads-log", me.profile.organization_id, me.id, args, page],
    queryFn: ({ signal }) => fetchLeadsLog({ ...args, _page: page }, signal),
    enabled: ready,
    refetchOnWindowFocus: "always",
  });

  const data = query.data;
  const employee = (id: string) => {
    const person = people.find((p) => p.id === id);
    return person ? personName(person) : undefined;
  };
  const teamName = (id: string) => teams.find((team) => team.id === id)?.name;
  const displayValue = (field: string, value: string | null) =>
    activityValue(field, value, employee, teamName);
  const canExport = data?.can_export ?? false;

  function change(key: keyof Filters, value: string) {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setPage(0);
  }

  async function exportCsv() {
    if (!canExport || exporting || !ready) return;
    setExporting(true);
    try {
      const records = await fetchLeadsLog({ ...args, _export: true });
      const rows = records.rows.flatMap((entry) =>
        entry.details.map((detail) => ({
          Company: entry.company_name ?? "",
          Lead: entry.lead_name,
          Employee:
            entry.employee_name ||
            (entry.actor_id ? "Employee unavailable" : "System / not recorded"),
          Team: entry.team_name ?? "",
          Date: logDate(entry.occurred_at),
          Time: logTime(entry.occurred_at),
          Activity: activityTitle(detail),
          Description: detail.description ?? "",
          Changes: detail.changes
            .map(
              ({ field, before, after }) =>
                `${activityField(field)}: ${displayValue(field, before)} → ${displayValue(field, after)}`,
            )
            .join("\n"),
        })),
      );
      if (!rows.length) return void toast.info("No activities match the filters.");
      const url = URL.createObjectURL(
        new Blob(["\uFEFF", serializeSafeCsv(rows)], { type: "text/csv;charset=utf-8" }),
      );
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `simex-leads-log-${new Date().toISOString().slice(0, 10)}.csv`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast.error(
        error && typeof error === "object" && "message" in error
          ? String(error.message)
          : "Unable to export the log.",
      );
    } finally {
      setExporting(false);
    }
  }

  const counters = [
    ["Total Activities", data?.total, FileClock],
    ["New Leads", data?.created, CirclePlus],
    ["Updated Leads", data?.updated, ClipboardPenLine],
    ["Deleted Leads", data?.deleted, Trash2],
    ["Currently Locked-In Projects", data?.locked, Lock],
  ] as const;
  const categoryLabel = (key: string) => leadsLogCategories[key as keyof typeof leadsLogCategories];
  const chips: [keyof Filters, string][] = [
    ["period", filters.period === "all" ? "" : periods[filters.period as keyof typeof periods]],
    ["from", filters.period === "custom" && filters.from ? `From ${filters.from}` : ""],
    ["to", filters.period === "custom" && filters.to ? `Through ${filters.to}` : ""],
    ["actor", filters.actor ? employee(filters.actor) || "Selected employee" : ""],
    ["category", filters.category ? categoryLabel(filters.category) : ""],
    ["team", filters.team ? teamName(filters.team) || "Selected team" : ""],
    [
      "source",
      filters.source === "system" ? "System" : filters.source === "employee" ? "Employee" : "",
    ],
    ["search", filters.search ? `Search: ${filters.search}` : ""],
    ["lead", filters.lead ? `Lead: ${filters.lead}` : ""],
    ["order", filters.order === "oldest" ? "Oldest first" : ""],
  ];

  return (
    <div>
      <PageHeader
        title="Leads Log"
        description="A timeline of lead changes and activity you have permission to view."
        actions={
          canExport && (
            <Button
              variant="outline"
              disabled={
                exporting ||
                !data?.total ||
                data.total > 5000 ||
                !ready ||
                query.isFetching ||
                search !== filters.search.trim() ||
                leadSearch !== filters.lead.trim()
              }
              onClick={() => void exportCsv()}
            >
              <ArrowDownToLine /> {exporting ? "Exporting…" : "Export CSV"}
            </Button>
          )
        }
      />
      <PageBody className="space-y-4">
        <dl
          aria-label="Activity summary"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5"
        >
          {counters.map(([name, count, Icon]) => (
            <div key={name} className="min-w-0 rounded-xl border bg-card p-3 sm:p-4">
              <dt className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Icon
                  className={`size-4 shrink-0 ${Icon === Lock ? "text-emerald-600" : "text-primary"}`}
                  aria-hidden="true"
                />
                {name}
              </dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
                {count?.toLocaleString("en-IN") ?? "—"}
              </dd>
            </div>
          ))}
        </dl>
        <section
          aria-label="Activity filters"
          className="space-y-3 rounded-xl border bg-card p-3 sm:p-4"
        >
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Search activities">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  className="pl-8"
                  maxLength={200}
                  placeholder="Description, employee or change"
                  value={filters.search}
                  onChange={(event) => change("search", event.target.value)}
                />
              </div>
            </Field>
            <Field label="Company or lead">
              <Input
                maxLength={200}
                placeholder="Company or project name"
                value={filters.lead}
                onChange={(event) => change("lead", event.target.value)}
              />
            </Field>
            <Choice
              label="Date range"
              value={filters.period}
              onChange={(value) => change("period", value)}
            >
              {Object.entries(periods).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Choice>
            <Choice
              label="Activity type"
              value={filters.category}
              onChange={(value) => change("category", value)}
            >
              <option value="">All activity types</option>
              {Object.entries(leadsLogCategories).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Choice>
            {filters.period === "custom" && (
              <>
                <Field label="From date">
                  <Input
                    className="crm-date-filter"
                    type="date"
                    max={filters.to || undefined}
                    value={filters.from}
                    onChange={(event) => change("from", event.target.value)}
                  />
                </Field>
                <Field label="Through date">
                  <Input
                    className="crm-date-filter"
                    type="date"
                    min={filters.from || undefined}
                    value={filters.to}
                    onChange={(event) => change("to", event.target.value)}
                  />
                </Field>
              </>
            )}
            <Choice
              label="Employee"
              value={filters.actor}
              onChange={(value) => change("actor", value)}
            >
              <option value="">All employees</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>
                  {personName(person)}
                </option>
              ))}
            </Choice>
            <Choice label="Team" value={filters.team} onChange={(value) => change("team", value)}>
              <option value="">All teams</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </Choice>
            <Choice
              label="Activity source"
              value={filters.source}
              onChange={(value) => change("source", value)}
            >
              <option value="">All sources</option>
              <option value="employee">Employee</option>
              <option value="system">System</option>
            </Choice>
            <Choice label="Sort" value={filters.order} onChange={(value) => change("order", value)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </Choice>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <Badge variant="outline" className="font-normal">
              {filters.period === "all" ? "All time · " : ""}Dhaka time
            </Badge>
            {chips
              .filter((entry) => entry[1])
              .map(([key, value]) => (
                <Button
                  key={key}
                  variant="secondary"
                  size="sm"
                  className="h-auto min-h-7 max-w-full gap-1 px-2 text-xs"
                  aria-label={`Remove ${key} filter`}
                  onClick={() => change(key, key === "period" ? "all" : initial[key])}
                >
                  <span className="truncate">{value}</span>
                  <X aria-hidden="true" className="size-3" />
                </Button>
              ))}
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                setFilters({ ...initial, period: "all" });
                setPage(0);
              }}
            >
              Clear filters
            </Button>
          </div>
        </section>

        {!ready ? (
          <p className="rounded-xl border bg-card p-5 text-sm">
            Select a start and end date to view activities.
          </p>
        ) : query.error ? (
          <ErrorState error={query.error} />
        ) : !data ? (
          <Loading label="Loading activities…" />
        ) : !data.rows.length ? (
          <div className="rounded-xl border border-dashed bg-card p-8 text-center">
            <FileClock className="mx-auto mb-2 size-6 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">
              {page ? "No activities on this page" : "No activities match these filters"}
            </p>
          </div>
        ) : (
          <section aria-label="Activity timeline" className="space-y-3">
            {data.rows.map((entry, index) => {
              const groupDate = logDate(entry.occurred_at);
              const previous = data.rows[index - 1];
              return (
                <div key={entry.id}>
                  {(!previous || logDate(previous.occurred_at) !== groupDate) && (
                    <h2 className="mb-2 flex items-center gap-2 px-1 text-sm font-semibold">
                      <CalendarDays className="size-4 text-muted-foreground" aria-hidden="true" />
                      {groupDate}
                    </h2>
                  )}
                  <TimelineEntry entry={entry} format={displayValue} />
                </div>
              );
            })}
          </section>
        )}
        {data && (page > 0 || data.total > PAGE_SIZE) && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p className="me-auto text-xs text-muted-foreground">
              Page {page + 1} of {Math.max(1, Math.ceil(data.total / PAGE_SIZE))}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft /> Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={(page + 1) * PAGE_SIZE >= data.total}
              onClick={() => setPage(page + 1)}
            >
              Next <ChevronRight />
            </Button>
          </div>
        )}
        {canExport && (data?.total ?? 0) > 5000 && (
          <p className="text-xs text-muted-foreground">
            Narrow the filters to export up to 5,000 activities.
          </p>
        )}
      </PageBody>
    </div>
  );
}

function TimelineEntry({
  entry,
  format,
}: {
  entry: LeadLogEntry;
  format: (field: string, value: string | null) => string;
}) {
  const event = entry.details[0];
  if (!event) return null;
  const Icon = iconForCategory[event.category as keyof typeof iconForCategory] ?? ClipboardPenLine;
  const detailCount = entry.details.reduce((total, detail) => total + detail.changes.length, 0);
  const company = entry.company_name?.trim();
  return (
    <article className="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5 rounded-xl border bg-card p-3 sm:gap-3 sm:p-4">
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${event.category === "lock_in" ? "bg-emerald-600/10 text-emerald-700 dark:text-emerald-400" : "bg-primary/10 text-primary"}`}
      >
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 space-y-2">
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="wrap-anywhere text-sm font-semibold">{company || entry.lead_name}</h3>
            {company && (
              <p className="wrap-anywhere text-xs text-muted-foreground">{entry.lead_name}</p>
            )}
          </div>
          {entry.active_lead ? (
            <Button variant="ghost" size="sm" className="h-7 px-1.5 text-xs" asChild>
              <Link to="/leads/$leadId" params={{ leadId: entry.lead_id }}>
                View lead <ArrowUpRight aria-hidden="true" />
              </Link>
            </Button>
          ) : (
            <Badge variant="outline">Deleted lead</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <p className="text-sm font-medium">{activityTitle(event)}</p>
          <p className="text-xs text-muted-foreground">
            {entry.employee_name ||
              (entry.actor_id ? "Employee unavailable" : "System / not recorded")}{" "}
            · <time dateTime={entry.occurred_at}>{logTime(entry.occurred_at)}</time>
          </p>
        </div>
        {event.description && (
          <p className="wrap-anywhere text-sm text-muted-foreground">{event.description}</p>
        )}
        {(detailCount > 0 || entry.details.length > 1) && (
          <details className="group rounded-md bg-muted/50 px-2.5">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 py-1.5 text-xs font-medium focus-visible:outline-ring">
              <ChevronDown className="size-3.5 group-open:rotate-180" aria-hidden="true" />
              {detailCount ? `View changes (${detailCount})` : "View details"}
            </summary>
            <div className="divide-y pb-1">
              {entry.details.map((detail, index) => (
                <div key={`${detail.action}:${index}`} className="py-1.5">
                  {entry.details.length > 1 && (
                    <p className="mb-1 text-xs font-semibold">{activityTitle(detail)}</p>
                  )}
                  {detail.changes.map(({ field, before, after }) => (
                    <div
                      key={field}
                      className="grid min-w-0 gap-1 py-1 text-xs sm:grid-cols-[minmax(0,8rem)_1fr]"
                    >
                      <p className="wrap-anywhere font-medium">{activityField(field)}</p>
                      <p className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                        {format(field, before)} <span aria-label="changed to">→</span>{" "}
                        <strong className="font-medium text-foreground">
                          {format(field, after)}
                        </strong>
                      </p>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>
    </article>
  );
}
