import { CustomerLogo } from "@/components/crm/customer-logo";
import { useCustomerLogos } from "@/lib/customer-logos";
import { useLead } from "@/hooks/use-leads";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useMe } from "@/hooks/use-me";
import { personName, usePeople } from "@/hooks/use-directory";
import { useSalesCategories } from "@/hooks/use-sales-catalog";
import { crmRpc, crmTable } from "@/lib/customer-workflows";
import { salesFeedOptions } from "@/lib/sales-records";
import { securedMoney } from "@/lib/secured-money";

const stages = {
  identified: "Opportunity identified",
  discussion: "Initial discussion",
  quotation: "Quotation submitted",
  negotiation: "Negotiation",
  awaiting: "Awaiting confirmation",
  won: "Won",
  lost: "Lost",
  cancelled: "Cancelled",
};
type Stage = keyof typeof stages;
type Opportunity = {
  id: string;
  lead_id: string;
  name: string;
  customer: string;
  lead_project?: boolean;
  category_id: string | null;
  additional_categories?: string[];
  employee_id: string | null;
  estimated_value: string;
  remaining: string | null;
  task_id?: string | null;
  related_project_reference?: string | null;
  stage: Stage;
  location: string | null;
  expected_on: string | null;
  follow_up_on: string | null;
  notes: string | null;
};
type Pipeline = { total: string; count: number; rows: Opportunity[]; matches: number };
const selectClass = "h-10 w-full min-w-0 rounded-md border bg-background px-2";
const wrap = "min-w-0 [overflow-wrap:anywhere]";

function usePipeline(
  lead: string | null,
  search: string,
  stage: string,
  page: number,
  limit = 25,
  enabled = true,
) {
  const { id, profile } = useMe();
  return useQuery({
    queryKey: ["crm-pipeline", profile.organization_id, id, lead, search, stage, page, limit],
    enabled,
    queryFn: ({ signal }) =>
      crmRpc<Pipeline>(
        "crm_pipeline",
        {
          _lead: lead,
          _search: search,
          _stage: stage || null,
          _offset: page * limit,
          _limit: limit,
        },
        signal,
      ),
  });
}

function OpportunityRow({
  row,
  action,
  logoPath,
  showLogo = false,
}: {
  row: Opportunity;
  action: () => void;
  logoPath?: string | null;
  showLogo?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={action}
      className="map-pipeline-row flex w-full min-w-0 items-start justify-between gap-2 rounded-md px-1.5 py-2 text-left text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      {showLogo && <CustomerLogo name={row.customer} path={logoPath ?? null} className="size-7" />}
      <span className={`${wrap} flex-1`}>
        <span className="map-pipeline-name block font-medium" title={row.name}>
          {row.name}
        </span>
        <span
          className="map-pipeline-customer block text-muted-foreground"
          title={`${row.customer} · ${stages[row.stage]}`}
        >
          {row.customer} · {stages[row.stage]}
        </span>
      </span>
      <span
        title={securedMoney(row.remaining, true)}
        className={`${wrap} max-w-[44%] text-right tabular-nums`}
      >
        {row.remaining === null ? "Restricted" : securedMoney(row.remaining)}
      </span>
    </button>
  );
}

export function MapPipeline({ onLead }: { onLead: (lead: string) => void }) {
  const summary = usePipeline(null, "", "", 0, 3);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<Opportunity | null>(null);
  const top = summary.data?.rows ?? [];
  const logos = useCustomerLogos(top.map((row) => row.lead_id));
  return (
    <>
      <section
        className="map-dashboard-pipeline-card map-dashboard-surface pointer-events-auto min-w-0 space-y-1 px-2 py-1"
        aria-label="Sales Pipeline"
      >
        <div className="map-pipeline-heading flex items-center justify-between gap-1">
          <h2 className="text-sm font-medium">Sales Pipeline</h2>
          <Button
            variant="link"
            size="sm"
            className="h-8 shrink-0 px-1 text-xs"
            onClick={() => setOpen(true)}
          >
            View All Projects
          </Button>
        </div>
        {summary.isError ? (
          <Button size="sm" variant="ghost" onClick={() => void summary.refetch()}>
            Couldn’t load pipeline · Retry
          </Button>
        ) : summary.isPending ? (
          <p className="text-xs text-muted-foreground">Loading pipeline…</p>
        ) : (
          <>
            <div className="map-pipeline-summary">
              <p
                className={`${wrap} text-sm font-medium tabular-nums`}
                title={securedMoney(summary.data.total, true)}
              >
                {securedMoney(summary.data.total)}
              </p>
              <p className="text-xs text-muted-foreground">
                {summary.data.count} active {summary.data.count === 1 ? "project" : "projects"}
              </p>
            </div>
            {top.length ? (
              <ul className="min-w-0 divide-y">
                {top.map((row) => (
                  <li key={row.id} className="min-w-0">
                    <OpportunityRow
                      row={row}
                      logoPath={logos.data?.[row.lead_id] ?? null}
                      showLogo
                      action={() => setSelected(row)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-1 text-xs text-muted-foreground">No active projects.</p>
            )}
          </>
        )}
      </section>
      {open && (
        <PipelineList
          onClose={() => setOpen(false)}
          onProject={(row) => {
            setOpen(false);
            setSelected(row);
          }}
        />
      )}
      {selected && (
        <MapProjectDetails
          row={selected}
          close={() => setSelected(null)}
          onLead={() => {
            setSelected(null);
            onLead(selected.lead_id);
          }}
        />
      )}
    </>
  );
}

function MapProjectDetails({
  row,
  close,
  onLead,
}: {
  row: Opportunity;
  close: () => void;
  onLead: () => void;
}) {
  const lead = useLead(row.lead_id);
  const access = lead.data?.access;
  if (lead.isError || !lead.data?.lead || !access) {
    return (
      <Sheet open onOpenChange={(open) => !open && close()}>
        <SheetContent>
          <SheetTitle>Project details</SheetTitle>
          <SheetDescription>
            {lead.isPending ? "Loading project…" : "Customer unavailable or access restricted."}
          </SheetDescription>
        </SheetContent>
      </Sheet>
    );
  }
  const canEdit = ["admin", "manager", "owner", "creator", "editor"].includes(access);
  return (
    <OpportunityEditor
      lead={row.lead_id}
      row={row}
      customer={row.customer}
      editable={canEdit || (!row.lead_project && access === "contributor")}
      close={close}
      onLead={onLead}
    />
  );
}

function PipelineList({
  onClose,
  onProject,
}: {
  onClose: () => void;
  onProject: (row: Opportunity) => void;
}) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [stage, setStage] = useState("");
  const [page, setPage] = useState(0);
  const query = usePipeline(null, term, stage, page);
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-xl pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <SheetTitle>Sales Pipeline</SheetTitle>
        <SheetDescription>
          Active opportunities ordered by remaining estimated value.
        </SheetDescription>
        <form
          className="my-3 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setTerm(search.trim());
            setPage(0);
          }}
        >
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search projects"
            placeholder="Search projects or customers"
            className="min-w-0 flex-1"
            maxLength={100}
          />
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <select
          aria-label="Project stage"
          className={selectClass}
          value={stage}
          onChange={(e) => {
            setStage(e.target.value);
            setPage(0);
          }}
        >
          <option value="">All active stages</option>
          {Object.entries(stages)
            .slice(0, 5)
            .map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
        </select>
        {query.isError && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Couldn’t load projects.
          </p>
        )}
        {query.isSuccess && !query.data.rows.length && (
          <p className="mt-2 text-sm text-muted-foreground">No matching projects.</p>
        )}
        <ul className="mt-2 divide-y">
          {query.data?.rows.map((row) => (
            <li key={row.id}>
              <OpportunityRow row={row} action={() => onProject(row)} />
            </li>
          ))}
        </ul>
        <PageControls page={page} setPage={setPage} count={query.data?.count ?? 0} />
      </SheetContent>
    </Sheet>
  );
}

function PageControls({
  page,
  setPage,
  count,
}: {
  page: number;
  setPage: (page: number) => void;
  count: number;
}) {
  if (!page && count <= 25) return null;
  return (
    <nav aria-label="Opportunity pages" className="mt-2 flex justify-between gap-2">
      <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
        Previous
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={(page + 1) * 25 >= count}
        onClick={() => setPage(page + 1)}
      >
        Next
      </Button>
    </nav>
  );
}

export function CustomerPipeline({
  lead,
  editable,
  customer,
  canEditLead,
}: {
  lead: string;
  editable: boolean;
  customer: string;
  canEditLead: boolean;
}) {
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const data = usePipeline(lead, "", "", page, 25, expanded);
  const [selected, setSelected] = useState<Opportunity | "new" | null>(null);
  const { data: people = [] } = usePeople();
  return (
    <details
      className="min-w-0"
      onToggle={(event) => {
        setExpanded(event.currentTarget.open);
        if (!event.currentTarget.open) setSelected(null);
      }}
    >
      <summary className="cursor-pointer text-base font-semibold">Customer projects</summary>
      <div className="mt-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {data.isSuccess && (
            <p className={`${wrap} text-sm`}>
              {securedMoney(data.data.total)} · {data.data.count} active projects
            </p>
          )}
          {editable && (
            <Button variant="outline" size="sm" onClick={() => setSelected("new")}>
              Add Project
            </Button>
          )}
        </div>
        {data.isPending && <p className="text-sm text-muted-foreground">Loading projects…</p>}
        {data.isError && (
          <Button variant="ghost" onClick={() => void data.refetch()}>
            Couldn’t load projects · Retry
          </Button>
        )}
        {data.isSuccess && !data.data.rows.length && (
          <p className="text-sm text-muted-foreground">No projects recorded.</p>
        )}
        <ul className="divide-y">
          {data.data?.rows.map((row) => (
            <li key={row.id}>
              <OpportunityRow row={row} action={() => setSelected(row)} />
              <p className={`${wrap} px-1.5 pb-2 text-xs text-muted-foreground`}>
                {personName(people.find((p) => p.id === row.employee_id))}
                {row.expected_on && ` · Expected ${row.expected_on}`}
              </p>
            </li>
          ))}
        </ul>
        <PageControls page={page} setPage={setPage} count={data.data?.matches ?? 0} />
      </div>
      {selected && (
        <OpportunityEditor
          lead={lead}
          row={selected === "new" ? null : selected}
          customer={customer}
          editable={editable && (selected === "new" || !selected.lead_project || canEditLead)}
          close={() => setSelected(null)}
        />
      )}
    </details>
  );
}

function OpportunityEditor({
  customer,
  lead,
  row,
  editable,
  close,
  onLead,
}: {
  lead: string;
  customer: string;
  row: Opportunity | null;
  editable: boolean;
  close: () => void;
  onLead?: () => void;
}) {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const categories = useSalesCategories();
  const roster = useMapReporting();
  const client = useQueryClient();
  const [linking, setLinking] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const [page, setPage] = useState(0);
  const sales = useQuery({
    ...salesFeedOptions({ customer: lead, status: "confirmed" }, page),
    enabled: linking,
  });
  const tasks = useQuery({
    queryKey: ["tasks", "opportunity", me.id, lead],
    enabled: editable,
    queryFn: async () => {
      const { data, error } = await crmTable("tasks")
        .select("id,title")
        .eq("lead_id", lead)
        .order("due_at", { ascending: false })
        .limit(25);
      if (error) throw error;
      return (data ?? []) as { id: string; title: string }[];
    },
  });
  const mutation = useMutation({
    mutationFn: (payload: Record<string, FormDataEntryValue | FormDataEntryValue[]>) =>
      crmRpc("crm_save_opportunity", {
        _id: row?.id ?? null,
        _lead: lead,
        _data: {
          ...payload,
          request_id: requestId,
          estimated_value: payload["estimated_value"] || "0",
        },
      }),
    onSuccess: async () => {
      await Promise.all(
        ["crm-pipeline", "crm-member-activity", "lead", "leads", "lead-detail"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      toast.success("Project saved");
      close();
    },
    onError: (error) => toast.error(error.message),
  });
  const link = useMutation({
    mutationFn: (sale: string) =>
      crmRpc("crm_link_opportunity_sale", { _opportunity: row!.id, _sale: sale }),
    onSuccess: async () => {
      await Promise.all(
        ["crm-pipeline", "crm-member-activity", "lead", "leads", "lead-detail"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      toast.success("Confirmed sale linked");
      setLinking(false);
    },
    onError: (error) => toast.error(error.message),
  });
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!mutation.isPending) {
      const form = new FormData(e.currentTarget);
      mutation.mutate({
        ...Object.fromEntries(form),
        additional_categories: form.getAll("additional_categories"),
      });
    }
  }
  const eligible = people.filter(
    (person) =>
      person.id === me.id ||
      person.id === row?.employee_id ||
      (person.status === "active" && roster.data?.some((member) => member.id === person.id)),
  );
  return (
    <Sheet open onOpenChange={(open) => !open && close()}>
      <SheetContent className="overflow-y-auto sm:max-w-md">
        <SheetTitle>{row ? row.name : "Add Project"}</SheetTitle>
        <SheetDescription>
          {customer} · Linked confirmed sales reduce the outstanding estimate.
        </SheetDescription>
        {onLead && (
          <Button variant="link" className="mt-2 px-0" onClick={onLead}>
            View Customer
          </Button>
        )}
        <form onSubmit={save} className="mt-4 grid min-w-0 gap-3 text-sm">
          <fieldset disabled={!editable || mutation.isPending} className="grid min-w-0 gap-3">
            <label className="grid gap-1">
              Project name
              <Input name="name" defaultValue={row?.name} required maxLength={200} />
            </label>
            <label className="grid gap-1">
              Product category
              <select
                className={selectClass}
                name="category_id"
                defaultValue={row?.category_id ?? ""}
              >
                <option value="">No category</option>
                {row?.category_id && !categories.data?.some((c) => c.id === row.category_id) && (
                  <option value={row.category_id}>Existing category</option>
                )}
                {categories.data
                  ?.filter((c) => c.active || c.id === row?.category_id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="grid gap-1">
              Estimated value (BDT)
              <Input
                name="estimated_value"
                defaultValue={row?.estimated_value}
                inputMode="decimal"
                pattern={
                  row?.lead_project ? "[0-9]{1,14}(\\.[0-9]{1,2})?" : "[0-9]{1,22}(\\.[0-9]{1,2})?"
                }
                placeholder="Optional"
              />
            </label>
            <label className="grid gap-1">
              Stage
              <select
                className={selectClass}
                name="stage"
                defaultValue={row?.stage ?? "identified"}
              >
                {Object.entries(stages).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              Responsible employee
              <select
                className={selectClass}
                name="employee_id"
                defaultValue={row ? (row.employee_id ?? "") : me.id}
                required
              >
                <option value="" disabled>
                  Select an employee
                </option>
                {row?.employee_id && !eligible.some((p) => p.id === row.employee_id) && (
                  <option value={row.employee_id}>Existing assignment</option>
                )}
                {eligible.map((p) => (
                  <option key={p.id} value={p.id}>
                    {personName(p)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              Project location
              <Input name="location" defaultValue={row?.location ?? ""} maxLength={300} />
            </label>
            <label className="grid gap-1">
              Expected order date
              <Input name="expected_on" type="date" defaultValue={row?.expected_on ?? ""} />
            </label>
            <label className="grid gap-1">
              Next follow-up date
              <Input name="follow_up_on" type="date" defaultValue={row?.follow_up_on ?? ""} />
            </label>
            <details className="min-w-0 rounded-md border p-2">
              <summary className="cursor-pointer">Additional project details</summary>
              <div className="mt-2 grid gap-2">
                <label className="grid min-w-0 gap-1">
                  Related project reference
                  <Input
                    name="related_project_reference"
                    defaultValue={row?.related_project_reference ?? ""}
                    maxLength={150}
                  />
                </label>
                <label className="grid min-w-0 gap-1">
                  Linked task
                  <select name="task_id" className={selectClass} defaultValue={row?.task_id ?? ""}>
                    <option value="">No linked task</option>
                    {row?.task_id && !tasks.data?.some((task) => task.id === row.task_id) && (
                      <option value={row.task_id}>Existing linked task</option>
                    )}
                    {tasks.data?.map((task) => (
                      <option value={task.id} key={task.id}>
                        {task.title}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset className="min-w-0">
                  <legend className="mb-1">Additional product categories</legend>
                  <div className="max-h-36 space-y-1 overflow-y-auto">
                    {categories.data
                      ?.filter((c) => c.active || row?.additional_categories?.includes(c.id))
                      .map((c) => (
                        <label key={c.id} className={`flex items-center gap-2 ${wrap}`}>
                          <input
                            type="checkbox"
                            name="additional_categories"
                            value={c.id}
                            defaultChecked={row?.additional_categories?.includes(c.id)}
                          />
                          {c.name}
                        </label>
                      ))}
                  </div>
                </fieldset>
              </div>
            </details>
            <label className="grid gap-1">
              Notes
              <textarea
                name="notes"
                className="min-h-20 rounded-md border bg-background p-2"
                maxLength={2000}
                defaultValue={row?.notes ?? ""}
              />
            </label>
          </fieldset>
          {editable && (
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? "Saving…" : "Save Project"}
            </Button>
          )}
        </form>
        {row && editable && (me.isAdmin || me.isManager) && (
          <div className="mt-4 space-y-2 border-t pt-3">
            <Button
              variant="outline"
              size="sm"
              aria-expanded={linking}
              onClick={() => setLinking(!linking)}
            >
              Link Confirmed Sale
            </Button>
            {linking && (
              <>
                {sales.isError && (
                  <p role="alert" className="text-sm text-destructive">
                    Couldn’t load confirmed sales.
                  </p>
                )}
                <ul className="divide-y">
                  {sales.data?.rows
                    .filter((sale) => sale.source === "sale" && sale.total !== null)
                    .map((sale) => (
                      <li
                        key={sale.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm"
                      >
                        <span className={wrap}>
                          {sale.sales_date} · {securedMoney(sale.total)}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={link.isPending}
                          onClick={() => link.mutate(sale.id)}
                        >
                          Link Sale
                        </Button>
                      </li>
                    ))}
                </ul>
                {sales.isSuccess && !sales.data.count && (
                  <p className="text-xs text-muted-foreground">No confirmed sales available.</p>
                )}
                <PageControls page={page} setPage={setPage} count={sales.data?.count ?? 0} />
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
