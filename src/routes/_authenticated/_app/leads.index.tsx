import { useCustomerLogos } from "@/lib/customer-logos";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useRef, useState } from "react";
import { LeadHeading } from "@/components/crm/lead-heading";
import { LeadProgress } from "@/components/crm/lead-progress";
import { PersonIdentity } from "@/components/crm/person-avatar";
import Papa from "papaparse";
import { serializeSafeCsv } from "@/lib/csv";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Filter,
  MapPinOff,
  Plus,
  Search,
  Upload,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { ErrorState, Loading, PriorityBadge, StatusBadge, fmtDate } from "@/components/crm/common";
import { LeadFormDialog } from "@/components/crm/lead-form";
import { LeadFilterFields, countActiveFilters } from "@/components/crm/lead-filters";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  fetchLeadListing,
  leadsPageQueryOptions,
  territoriesQueryOptions,
  type Lead,
  type LeadFilters,
} from "@/hooks/use-leads";
import { usePeopleMap, useTeamsMap, personName } from "@/hooks/use-directory";
import { useMe } from "@/hooks/use-me";
import { PRIORITIES, leadCode, statusMeta, type LeadPriority } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/leads/")({
  validateSearch: (search: Record<string, unknown>): { created?: "mine" | "recent" } => {
    const created = search["created"];
    return created === "mine" || created === "recent" ? { created } : {};
  },
  head: () => ({
    meta: [
      { title: "Leads · SIMEX CRM" },
      {
        name: "description",
        content: "Search, filter, import and export the leads you can access.",
      },
      { property: "og:title", content: "Leads · SIMEX CRM" },
      {
        property: "og:description",
        content: "Search, filter, import and export the leads you can access.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LeadsPage,
});

const PAGE = 25;

function LeadsPage() {
  const navigate = useNavigate();
  const { created } = Route.useSearch();
  const { id } = useMe();
  const people = usePeopleMap();
  const teams = useTeamsMap();
  const [filters, setFilters] = useState<LeadFilters>({});
  const deferred = useDeferredValue(filters);
  const scopedFilters = created === "mine" ? { ...deferred, creatorId: id } : deferred;
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<{ col: string; asc: boolean }>({
    col: "updated_at",
    asc: false,
  });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const { data: territories = [] } = useQuery(territoriesQueryOptions);
  const q = useQuery(
    leadsPageQueryOptions(
      scopedFilters,
      page,
      PAGE,
      created && sort.col === "updated_at" ? { col: "created_at", asc: false } : sort,
    ),
  );
  const overview = useQuery(leadsPageQueryOptions({}, 0, 1, { col: "updated_at", asc: false }));
  const logos = useCustomerLogos(q.data?.rows.map((lead) => lead.id) ?? []);
  const total = q.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const setF = (f: LeadFilters) => {
    setFilters(f);
    setPage(0);
  };

  async function exportCsv() {
    const all: Lead[] = [];
    try {
      for (let from = 0; ; from += 500) {
        const result = await fetchLeadListing(
          created === "mine" ? { ...filters, creatorId: id } : filters,
          from,
          500,
          { col: "created_at", asc: true },
        );
        all.push(...result.rows);
        if (result.rows.length < 500) break;
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Export failed");
      return;
    }
    const rows = all.map((l) => ({
      lead_id: leadCode(l.lead_number),
      name: l.name,
      company: l.company_name,
      contact_person: l.contact_person,
      phone: l.phone,
      email: l.email,
      address: l.address,
      latitude: l.latitude,
      longitude: l.longitude,
      source: l.source,
      status: statusMeta(l.status).label,
      priority: l.priority,
      team: teams.get(l.team_id ?? "")?.name ?? "",
      owner: l.owner_id ? personName(people.get(l.owner_id)) : "",
      next_follow_up: l.next_follow_up_at,
      project_type: l.project_type,
      boq_status: l.boq_status,
      created_at: l.created_at,
    }));
    const blob = new Blob([serializeSafeCsv(rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `simex-leads-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast.success(`Exported ${rows.length} leads`);
  }

  const n = countActiveFilters(filters);
  const clearCreationFilter = () => {
    setPage(0);
    void navigate({ to: "/leads", search: {} });
  };
  return (
    <div>
      <PageHeader
        title={overview.data ? `Leads (${overview.data.summary.total})` : "Leads"}
        description="All leads you're allowed to see, by ownership, collaboration or team scope."
        actions={
          <>
            <Button variant="outline" onClick={() => setImportOpen(true)}>
              <Upload /> Import CSV
            </Button>
            <Button variant="outline" onClick={exportCsv}>
              <Download /> Export CSV
            </Button>
            <Button onClick={() => setAddOpen(true)}>
              <Plus /> Add lead
            </Button>
          </>
        }
      />
      <PageBody className="space-y-4">
        {created === "mine" && (
          <Button variant="outline" size="sm" className="mb-2" onClick={clearCreationFilter}>
            Created by me · Clear filter
          </Button>
        )}

        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {(
            [
              ["Total accessible", overview.data?.summary.total, {}],
              ["Assigned", overview.data?.summary.assigned, { assigned: true }],
              ["Unassigned", overview.data?.summary.unassigned, { unassigned: true }],
              ["Follow-ups due", overview.data?.summary.due, { due: true }],
            ] as const
          ).map(([label, count, patch]) => (
            <Button
              key={label}
              variant="outline"
              className="h-auto flex-col items-start gap-1 p-3"
              onClick={() => {
                clearCreationFilter();
                setF(patch);
              }}
            >
              <span className="text-xs text-muted-foreground">{label}</span>
              <span className="text-xl font-medium">{count ?? "—"}</span>
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["All Leads", {}, !n && !created],
              ["My Leads", { ownerId: id, unassigned: undefined }, filters.ownerId === id],
              ["Assigned", { assigned: true, unassigned: undefined }, !!filters.assigned],
              [
                "Unassigned",
                { unassigned: true, assigned: undefined, ownerId: undefined },
                !!filters.unassigned,
              ],
              [
                "High Priority",
                { priorities: ["high"] as LeadPriority[] },
                filters.priorities?.includes("high"),
              ],
              ["Follow-up Due", { due: true }, !!filters.due],
              ["Recently Visited", { visit: "recent" }, filters.visit === "recent"],
              ["Never Visited", { visit: "never" }, filters.visit === "never"],
              ["Has Active Projects", { projects: "yes" }, filters.projects === "yes"],
            ] as [string, LeadFilters, boolean | undefined][]
          ).map(([label, patch, active]) => (
            <Button
              key={label}
              size="sm"
              variant={active ? "default" : "outline"}
              aria-pressed={!!active}
              onClick={() => {
                if (label === "All Leads") {
                  setF({});
                  clearCreationFilter();
                  return;
                }
                const next = { ...filters, ...patch };
                if (active)
                  for (const key of Object.keys(patch)) delete next[key as keyof LeadFilters];
                setF(next);
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <div className="relative col-span-2 min-w-0 sm:flex-1 sm:basis-64">
            <Search className="absolute left-3 top-3.5 size-4 text-muted-foreground" />
            <Input
              className="pl-8"
              placeholder="Search name, company, phone, address, source"
              value={filters.q ?? ""}
              onChange={(e) => setF({ ...filters, q: e.target.value })}
            />
          </div>
          <Button variant="outline" onClick={() => setFiltersOpen(true)}>
            <Filter /> Filters {n > 0 && <Badge className="ml-1 h-5 px-1.5">{n}</Badge>}
          </Button>
          {n > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                setF({});
                clearCreationFilter();
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        {q.error ? (
          <ErrorState error={q.error} />
        ) : (
          <div>
            <div className="space-y-3 lg:hidden">
              {q.isLoading && <Loading />}
              {!q.isLoading && q.data?.rows.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No leads match these filters.
                </p>
              )}
              {q.data?.rows.map((l) => (
                <article key={l.id} className="rounded-lg border bg-card p-4">
                  <Button
                    variant="ghost"
                    className="block h-auto w-full whitespace-normal p-0 text-left hover:bg-transparent"
                    onClick={() => navigate({ to: "/leads/$leadId", params: { leadId: l.id } })}
                  >
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                      <div className="min-w-0">
                        <LeadHeading showCategory lead={l} logo={logos.data?.[l.id] ?? null} />

                        <p className="mt-1 text-xs text-muted-foreground">
                          {leadCode(l.lead_number)}
                          {l.source ? ` · ${l.source}` : ""}
                          {l.relationship_type
                            ? ` · ${l.relationship_type === "customer" ? "Customer" : "Prospect"}`
                            : ""}
                        </p>
                      </div>
                      {l.latitude == null && (
                        <MapPinOff className="size-4 text-warning" aria-label="Not on map" />
                      )}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <StatusBadge status={l.status} />
                      <PriorityBadge priority={l.priority} />
                    </div>
                  </Button>
                  <div className="mt-4 grid grid-cols-2 gap-3 border-t pt-3 text-sm">
                    <div>
                      <p className="mb-1 text-xs text-muted-foreground">Assigned to</p>
                      {l.owner_id ? (
                        <PersonIdentity person={people.get(l.owner_id)} />
                      ) : (
                        <span className="text-warning">Unassigned</span>
                      )}
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Team</p>
                      {teams.get(l.team_id ?? "")?.name ?? "—"}
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Follow-up</p>
                      {fmtDate(l.next_follow_up_at)}
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Last visit</p>
                      {fmtDate(l.last_visit ?? null)}
                    </div>
                  </div>
                  <div className="mt-3 border-t pt-2">
                    <LeadProgress lead={l} />
                  </div>
                </article>
              ))}
            </div>
            <div className="hidden overflow-hidden rounded-lg border bg-card lg:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    {[
                      ["name", "Lead"],
                      ["status", "Status"],
                      ["priority", "Priority"],
                      [null, "Owner"],
                      [null, "Team"],
                      [null, "Progress"],
                      ["next_follow_up_at", "Follow-up"],
                      ["updated_at", "Updated"],
                    ].map(([col, label]) => (
                      <TableHead key={label}>
                        {col ? (
                          <button
                            className="inline-flex items-center gap-1"
                            onClick={() =>
                              setSort((s) => ({ col: col, asc: s.col === col ? !s.asc : true }))
                            }
                          >
                            {label}{" "}
                            {sort.col === col &&
                              (sort.asc ? (
                                <ArrowUp className="size-3" />
                              ) : (
                                <ArrowDown className="size-3" />
                              ))}
                          </button>
                        ) : (
                          label
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {q.isLoading && (
                    <TableRow>
                      <TableCell colSpan={9}>
                        <Loading />
                      </TableCell>
                    </TableRow>
                  )}
                  {!q.isLoading && q.data?.rows.length === 0 && (
                    <TableRow>
                      <TableCell
                        colSpan={9}
                        className="py-10 text-center text-sm text-muted-foreground"
                      >
                        No leads match these filters.
                      </TableCell>
                    </TableRow>
                  )}
                  {q.data?.rows.map((l) => (
                    <TableRow
                      key={l.id}
                      className="cursor-pointer"
                      onClick={() => navigate({ to: "/leads/$leadId", params: { leadId: l.id } })}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="min-w-0 max-w-64">
                            <LeadHeading showCategory lead={l} logo={logos.data?.[l.id] ?? null} />

                            <p className="font-mono text-xs text-muted-foreground">
                              {leadCode(l.lead_number)}
                              {l.source ? ` · ${l.source}` : ""}
                              {l.relationship_type
                                ? ` · ${l.relationship_type === "customer" ? "Customer" : "Prospect"}`
                                : ""}
                            </p>
                          </div>
                          {l.latitude == null && (
                            <MapPinOff
                              className="size-3.5 shrink-0 text-warning"
                              aria-label="Not on map"
                            />
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={l.status} />
                      </TableCell>
                      <TableCell>
                        <PriorityBadge priority={l.priority} />
                      </TableCell>
                      <TableCell className="text-sm">
                        {l.owner_id ? (
                          <PersonIdentity person={people.get(l.owner_id)} />
                        ) : (
                          <span className="text-warning">Unassigned</span>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {teams.get(l.team_id ?? "")?.name ?? "—"}
                      </TableCell>
                      <TableCell>
                        <LeadProgress lead={l} />
                      </TableCell>
                      <TableCell className="text-sm">
                        {fmtDate(l.next_follow_up_at)}
                        <div className="text-xs text-muted-foreground">
                          Last visit: {fmtDate(l.last_visit ?? null)}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {fmtDate(l.updated_at)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="flex flex-col gap-2 border-t px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span className="text-muted-foreground">
                {total} matching leads · page {page + 1} of {pages}
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page + 1 >= pages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          </div>
        )}
      </PageBody>

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent className="overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Filter leads</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-6">
            <LeadFilterFields
              value={filters}
              onChange={setF}
              territories={territories}
              extended
              sources={overview.data?.sources ?? []}
            />
          </div>
        </SheetContent>
      </Sheet>
      <LeadFormDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onSaved={(id) => navigate({ to: "/leads/$leadId", params: { leadId: id } })}
      />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}

type ImportRow = Record<string, string>;
const pick = (r: ImportRow, ...keys: string[]) => {
  for (const k of keys) {
    const hit = Object.keys(r).find(
      (x) =>
        x
          .trim()
          .toLowerCase()
          .replace(/[\s-]+/g, "_") === k,
    );
    if (hit && r[hit]?.trim()) return r[hit]!.trim();
  }
  return "";
};

function ImportDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: number; skipped: string[] } | null>(null);

  function onFile(f: File | undefined) {
    if (!f) return;
    setResult(null);
    Papa.parse<ImportRow>(f, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => setRows(res.data.slice(0, 2000)),
      error: (e) => toast.error(e.message),
    });
  }

  async function run() {
    setBusy(true);
    let ok = 0;
    const skipped: string[] = [];
    for (const [i, r] of rows.entries()) {
      const name = pick(r, "name", "lead_name", "lead");
      if (!name) {
        skipped.push(`Row ${i + 2}: missing name`);
        continue;
      }
      const phone = pick(r, "phone", "phone_number", "mobile");
      const email = pick(r, "email");
      if (phone || email) {
        const { data: d } = await supabase.rpc("find_lead_duplicates", {
          _phone: phone,
          _email: email,
        });
        if (d && d.length) {
          skipped.push(`Row ${i + 2}: possible duplicate of "${d[0]?.name}"`);
          continue;
        }
      }
      const lat = Number(pick(r, "latitude", "lat"));
      const lng = Number(pick(r, "longitude", "lng", "lon"));
      const hasCoords =
        pick(r, "latitude", "lat") !== "" &&
        pick(r, "longitude", "lng", "lon") !== "" &&
        !Number.isNaN(lat) &&
        !Number.isNaN(lng) &&
        Math.abs(lat) <= 90 &&
        Math.abs(lng) <= 180;
      const prio = pick(r, "priority").toLowerCase();
      const value = Number(pick(r, "estimated_value", "value"));
      const { error } = await supabase.from("leads").insert({
        name,
        company_name: pick(r, "company", "company_name") || null,
        contact_person: pick(r, "contact_person", "contact") || null,
        phone: phone || null,
        email: email || null,
        address: pick(r, "address") || null,
        latitude: hasCoords ? lat : null,
        longitude: hasCoords ? lng : null,
        source: pick(r, "source", "lead_source") || "CSV import",
        priority: (PRIORITIES.some((p) => p.value === prio) ? prio : "normal") as LeadPriority,
        description: pick(r, "description", "notes") || null,
        project_type: pick(r, "project_type") || null,
        estimated_value: pick(r, "estimated_value", "value") && !Number.isNaN(value) ? value : null,
        organization_id: me.profile.organization_id,
        created_by: me.id,
      });
      if (error) skipped.push(`Row ${i + 2}: ${error.message}`);
      else ok++;
    }
    setBusy(false);
    setResult({ ok, skipped });
    void qc.invalidateQueries({ queryKey: ["leads"] });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) {
          setRows([]);
          setResult(null);
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Import leads from CSV</DialogTitle>
          <DialogDescription>
            Columns: name (required), company, contact_person, phone, email, address, latitude,
            longitude, source, priority, description, project_type, estimated_value. Rows that look
            like duplicates (same phone or email) are skipped, never merged.
          </DialogDescription>
        </DialogHeader>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <Button variant="outline" onClick={() => fileRef.current?.click()}>
          <Upload /> Choose CSV file
        </Button>
        {rows.length > 0 && !result && (
          <p className="text-sm">
            {rows.length} rows ready to import into your primary team as New, unassigned leads.
          </p>
        )}
        {result && (
          <div className="max-h-56 space-y-1 overflow-y-auto rounded-lg border p-3 text-sm">
            <p className="font-medium text-success">{result.ok} leads imported</p>
            {result.skipped.length > 0 && (
              <p className="font-medium text-warning">{result.skipped.length} skipped</p>
            )}
            {result.skipped.map((s) => (
              <p key={s} className="text-xs text-muted-foreground">
                {s}
              </p>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button onClick={run} disabled={busy || rows.length === 0 || !!result}>
            {busy ? "Importing…" : "Import"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
