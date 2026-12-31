import {
  HistoryFilterFields,
  HistoryField,
  HistoryPerson,
  HistoryPagination,
} from "./activity-history";
import { emptyHistoryFilters, historyDateBounds, visitDuration } from "@/lib/activity-history";
import { LeadLocationPicker } from "./lead-location-picker";
import { useMobileDialogViewport } from "@/hooks/use-mobile-dialog-viewport";
import { VisitPurposeSelect } from "./visit-purpose-select";
import {
  matchingVisitPurpose,
  resolveVisitPurpose,
  type ScheduledVisitPurpose,
} from "@/lib/visit-purposes";
import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { AddressAutocomplete } from "./address-autocomplete";
import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMe } from "@/hooks/use-me";
import { useLead } from "@/hooks/use-leads";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import {
  crmRpc,
  crmTable,
  dhakaTime,
  type CustomerLocation,
  type CustomerVisit,
} from "@/lib/customer-workflows";

export const compactSelect =
  "h-11 min-w-0 max-w-full w-full rounded-md border border-input bg-background px-3 text-base md:text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50";

export function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 grid-cols-1 gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}

async function listLocations(leadId: string) {
  const { data, error } = await crmTable("crm_customer_locations")
    .select("*")
    .eq("lead_id", leadId)
    .order("is_primary", { ascending: false })
    .order("name");
  if (error) throw error;
  return (data ?? []) as CustomerLocation[];
}

const locationKinds: Record<string, string> = {
  head_office: "Head office",
  branch: "Branch office",
  factory: "Factory",
  warehouse: "Warehouse",
  project_site: "Project site",
  other: "Other",
};

export function CustomerLocations({
  leadId,
  canEdit,
  onLocate,
}: {
  leadId: string;
  canEdit: boolean;
  onLocate?: ((lat: number, lng: number) => void) | undefined;
}) {
  const qc = useQueryClient();
  const key = ["crm-customer-locations", leadId];
  const q = useQuery({ queryKey: key, queryFn: () => listLocations(leadId) });
  const [editing, setEditing] = useState<CustomerLocation | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const row = editing === "new" ? null : editing;
  const [picking, setPicking] = useState(false);
  const viewportStyle = useMobileDialogViewport(!!editing);
  const [coordinateForm, setCoordinateForm] = useState({ address: "", lat: "", lng: "" });
  function openLocation(target: CustomerLocation | "new") {
    setCoordinateForm(
      target === "new"
        ? { address: "", lat: "", lng: "" }
        : {
            address: target.address ?? "",
            lat: String(target.latitude ?? ""),
            lng: String(target.longitude ?? ""),
          },
    );
    setPicking(false);
    setEditing(target);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const fields = new FormData(event.currentTarget);
    try {
      await crmRpc("crm_save_customer_location", {
        _lead: leadId,
        _id: row?.id ?? null,
        _data: {
          ...Object.fromEntries(fields),
          is_primary: fields.has("is_primary"),
          active: fields.has("active"),
        },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: key }),
        qc.invalidateQueries({ queryKey: ["crm-map-customer-locations"] }),
        qc.invalidateQueries({ queryKey: ["leads"] }),
        qc.invalidateQueries({ queryKey: ["lead", leadId] }),
      ]);
      setEditing(null);
      toast.success("Customer location saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {canEdit && (
        <Button variant="outline" size="sm" onClick={() => openLocation("new")}>
          Add location
        </Button>
      )}
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading locations…</p>}
      {q.isError && (
        <p role="alert" className="text-sm text-destructive">
          {q.error.message}
        </p>
      )}
      {q.isSuccess && !q.data.length && (
        <p className="text-sm text-muted-foreground">No registered locations.</p>
      )}
      {q.data?.map((location) => (
        <article
          key={location.id}
          className="flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 text-sm"
        >
          <div className="min-w-0">
            <p className="font-semibold">{location.name}</p>
            <p className="text-muted-foreground">
              {locationKinds[location.kind]}
              {location.is_primary ? " · Primary" : ""}
              {location.active ? "" : " · Inactive"}
            </p>
            {location.address && <p>{location.address}</p>}
            {location.notes && <p className="whitespace-pre-wrap break-words">{location.notes}</p>}
          </div>
          <div className="flex gap-1">
            {onLocate && location.latitude != null && location.longitude != null && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onLocate(location.latitude!, location.longitude!)}
              >
                Locate
              </Button>
            )}
            {canEdit && (
              <Button size="sm" variant="outline" onClick={() => openLocation(location)}>
                Edit
              </Button>
            )}
          </div>
        </article>
      ))}
      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open && picking) setPicking(false);
          else if (!open && !busy) setEditing(null);
        }}
      >
        <DialogContent
          style={viewportStyle}
          className="crm-mobile-form-dialog flex min-w-0 max-h-[92dvh] flex-col overflow-hidden"
        >
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {picking ? "Select location" : row ? "Edit location" : "Add location"}
            </DialogTitle>
            <DialogDescription>Register a physical location for this customer.</DialogDescription>
          </DialogHeader>
          {picking && (
            <LeadLocationPicker
              address={coordinateForm.address}
              point={
                coordinateForm.lat &&
                coordinateForm.lng &&
                Number.isFinite(Number(coordinateForm.lat)) &&
                Number.isFinite(Number(coordinateForm.lng))
                  ? { lat: Number(coordinateForm.lat), lng: Number(coordinateForm.lng) }
                  : null
              }
              onCancel={() => setPicking(false)}
              onConfirm={(point, address) => {
                setCoordinateForm({ address, lat: String(point.lat), lng: String(point.lng) });
                setPicking(false);
              }}
            />
          )}
          <form
            key={row?.id ?? "new"}
            onSubmit={save}
            className={
              picking
                ? "hidden"
                : "grid min-h-0 min-w-0 grid-cols-1 gap-3 overflow-y-auto overscroll-contain"
            }
          >
            <FormField label="Location name">
              <Input name="name" defaultValue={row?.name} required maxLength={120} />
            </FormField>
            <FormField label="Location type">
              <select className={compactSelect} name="kind" defaultValue={row?.kind ?? "other"}>
                {Object.entries(locationKinds).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </FormField>
            <div className="grid min-w-0 grid-cols-1 gap-1.5 text-sm">
              <span className="font-medium">Address</span>
              <AddressAutocomplete
                value={coordinateForm.address}
                onChange={(address) => setCoordinateForm((prev) => ({ ...prev, address }))}
                onSelect={(option) =>
                  setCoordinateForm({
                    address: option.address,
                    lat: String(option.latitude),
                    lng: String(option.longitude),
                  })
                }
              />
              <input type="hidden" name="address" value={coordinateForm.address} />
            </div>
            <Button type="button" variant="outline" onClick={() => setPicking(true)}>
              Select location on map
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <FormField label="Latitude">
                <Input
                  name="latitude"
                  type="number"
                  step="any"
                  min="-90"
                  max="90"
                  value={coordinateForm.lat}
                  onChange={(e) => setCoordinateForm((prev) => ({ ...prev, lat: e.target.value }))}
                />
              </FormField>
              <FormField label="Longitude">
                <Input
                  name="longitude"
                  type="number"
                  step="any"
                  min="-180"
                  max="180"
                  value={coordinateForm.lng}
                  onChange={(e) => setCoordinateForm((prev) => ({ ...prev, lng: e.target.value }))}
                />
              </FormField>
            </div>
            <FormField label="Notes">
              <Textarea name="notes" rows={2} defaultValue={row?.notes ?? ""} />
            </FormField>
            <div className="flex flex-wrap gap-4 text-sm">
              <label>
                <input type="checkbox" name="is_primary" defaultChecked={row?.is_primary} /> Primary
                location
              </label>
              <label>
                <input type="checkbox" name="active" defaultChecked={row?.active ?? true} /> Active
              </label>
            </div>
            <details className="rounded-md border p-2">
              <summary className="cursor-pointer text-sm">Visit detection settings</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <FormField label="Radius (metres)">
                  <Input
                    name="visit_radius_m"
                    type="number"
                    min={25}
                    max={500}
                    placeholder="Organization default"
                    defaultValue={row?.visit_radius_m ?? ""}
                  />
                </FormField>
                <FormField label="Minimum dwell (minutes)">
                  <Input
                    name="visit_dwell_minutes"
                    type="number"
                    min={2}
                    max={60}
                    placeholder="Organization default"
                    defaultValue={row?.visit_dwell_minutes ?? ""}
                  />
                </FormField>
              </div>
            </details>
            <Button type="submit" disabled={busy}>
              Save location
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function CustomerVisits({
  leadId,
  canRecord,
  startRecording = false,
  onRecordClosed,
}: {
  leadId?: string;
  canRecord: boolean;
  startRecording?: boolean;
  onRecordClosed?: () => void;
}) {
  const { data: workflowOptions } = useWorkflowOptions();
  const visitOutcomes = workflowLabels(workflowOptions, "visit_outcome");
  const visitActions = workflowLabels(workflowOptions, "follow_up_action");
  const qc = useQueryClient();
  const people = usePeopleMap();
  const [editing, setEditing] = useState<CustomerVisit | "new" | null>(
    startRecording ? "new" : null,
  );
  const [historical, setHistorical] = useState(false);
  const [timing, setTiming] = useState(false);
  const [reason, setReason] = useState("");
  const [purposeOverride, setPurpose] = useState<string | null>(null);
  const [visitLocation, setVisitLocation] = useState<string | null>(null);
  const [arrivalInput, setArrivalInput] = useState("");
  const [recordedNow, setRecordedNow] = useState(Date.now);
  const [outcome, setOutcome] = useState("");
  const [nextAction, setNextAction] = useState("");
  const [notesOpen, setNotesOpen] = useState(false);
  const resetFields = () => {
    setHistorical(false);
    setTiming(false);
    setReason("");
    setPurpose(null);
    setVisitLocation(null);
    setArrivalInput("");
    setRecordedNow(Date.now());
    setOutcome("");
    setNextAction("");
    setNotesOpen(false);
  };
  const needsNotes = outcome === "Other";
  const followUp =
    !!nextAction &&
    !["no action required", "no follow-up", "no follow-up required"].includes(
      nextAction.toLowerCase(),
    );
  const [visitRequest, setVisitRequest] = useState(() =>
    startRecording ? crypto.randomUUID() : "",
  );
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState(emptyHistoryFilters);
  const bounds = historyDateBounds(filters.from, filters.to);
  const q = useQuery({
    queryKey: ["crm-visits", leadId, page, filters],
    enabled: !startRecording && !bounds.invalid,
    queryFn: async ({ signal }) => {
      let req = crmTable("crm_customer_visits")
        .select("*,crm_customer_locations(name,address)", { count: "exact" })
        .neq("status", "dismissed")
        .order("arrived_at", { ascending: false })
        .order("id");
      req = leadId ? req.eq("lead_id", leadId) : req.eq("status", "suggested");
      if (bounds.start) req = req.gte("arrived_at", bounds.start);
      if (bounds.end) req = req.lt("arrived_at", bounds.end);
      if (filters.employee) req = req.eq("employee_id", filters.employee);
      const { data, error, count } = await req.range(page * 15, page * 15 + 14).abortSignal(signal);
      if (error) throw error;
      return {
        rows: (data ?? []) as (CustomerVisit & {
          crm_customer_locations?: { name: string; address: string | null } | null;
        })[],
        count: count ?? 0,
      };
    },
  });
  const suggestion = editing === "new" ? null : editing;
  const target = suggestion?.lead_id ?? leadId;
  const me = useMe();
  const customer = useLead(editing ? target : undefined);
  const locations = useQuery({
    queryKey: ["crm-customer-locations", target],
    enabled: !!editing && !!target,
    queryFn: () => listLocations(target!),
  });
  const alternatives = useQuery({
    queryKey: ["crm-visits", "choices", suggestion?.id],
    enabled: !!suggestion?.id && (suggestion.possible_location_count ?? 0) > 1,
    queryFn: ({ signal }) =>
      crmRpc<{ location_id: string; lead_id: string; location: string; customer: string }[]>(
        "crm_visit_choices",
        { _visit: suggestion!.id },
        signal,
      ),
  });
  const activeLocations = locations.data?.filter((location) => location.active) ?? [];
  const selectedLocation =
    visitLocation ??
    (suggestion
      ? (suggestion.location_id ?? "")
      : activeLocations.length === 1
        ? activeLocations[0]!.id
        : "");
  const candidate = alternatives.data?.find((choice) => choice.location_id === selectedLocation);
  const purposeLead = candidate?.lead_id ?? target;
  const arrival = suggestion
    ? Date.parse(suggestion.arrived_at)
    : arrivalInput && (historical || timing)
      ? Date.parse(arrivalInput + "+06:00")
      : historical
        ? NaN
        : recordedNow;
  const matchingTasks = useQuery({
    queryKey: ["tasks", "visit-purpose", me.profile.organization_id, me.id, purposeLead, arrival],
    enabled:
      !!editing &&
      !!purposeLead &&
      Number.isFinite(arrival) &&
      (!suggestion || suggestion.employee_id === me.id),
    queryFn: async ({ signal }) => {
      const { data, error } = await crmTable("tasks")
        .select("id,due_at,visit_location_id,visit_purpose")
        .eq("organization_id", me.profile.organization_id)
        .eq("lead_id", purposeLead!)
        .eq("assigned_to", me.id)
        .eq("kind", "site_visit")
        .in("status", ["pending", "in_progress"])
        .gte("due_at", new Date(arrival - 2 * 3600000).toISOString())
        .lte("due_at", new Date(arrival + 2 * 3600000).toISOString())
        .abortSignal(signal);
      if (error) throw error;
      return (data ?? []) as ScheduledVisitPurpose[];
    },
  });
  const scheduledPurpose = matchingVisitPurpose(
    matchingTasks.data ?? [],
    arrival,
    selectedLocation || null,
  );
  const purpose = purposeOverride ?? scheduledPurpose ?? "";
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || busy) return;
    const form = new FormData(event.currentTarget);
    const actualPurpose = resolveVisitPurpose(purpose, String(form.get("purpose_custom") ?? ""));
    if (!actualPurpose) return void toast.error("Choose or describe a visit purpose");
    form.delete("purpose_custom");
    await record(
      target,
      suggestion?.location_id ?? (String(form.get("location_id") || "") || null),
      suggestion?.id ?? null,
      {
        request_id: suggestion ? null : visitRequest,
        ...Object.fromEntries(form),
        purpose: actualPurpose,
        historical,
        historical_reason: historical
          ? reason === "Other"
            ? String(form.get("historical_reason") ?? "")
            : reason
          : null,
        create_follow_up_task: form.has("create_follow_up_task"),
        add_completed_task: form.has("add_completed_task"),
        ...Object.fromEntries(
          ["arrived_at", "departed_at", "follow_up_at"].map((key) => [
            key,
            form.get(key) ? form.get(key) + "+06:00" : null,
          ]),
        ),
      },
    );
  }
  async function record(
    target: string,
    location: string | null,
    suggestionId: string | null,
    data: Record<string, unknown>,
  ) {
    setBusy(true);
    try {
      await crmRpc("crm_save_visit", {
        _lead: target,
        _location: location,
        _suggestion: suggestionId,
        _data: data,
      });
      await Promise.all(
        ["crm-visits", "crm-last-visits", "tasks", "map-tasks", "leads"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
      setEditing(null);
      onRecordClosed?.();
      toast.success(data["action"] === "dismiss" ? "Suggestion dismissed" : "Visit recorded");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {leadId && canRecord && !startRecording && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            resetFields();
            setVisitRequest(crypto.randomUUID());
            setEditing("new");
          }}
        >
          Record visit
        </Button>
      )}
      {leadId && !startRecording && (
        <HistoryFilterFields
          filters={filters}
          people={people}
          onChange={(next) => {
            setFilters(next);
            setPage(0);
          }}
        />
      )}
      {bounds.invalid && (
        <p role="alert" className="text-sm text-destructive">
          Choose a valid date range.
        </p>
      )}
      {q.isLoading && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading visits…
        </p>
      )}
      {q.isError && (
        <p role="alert" className="text-sm text-destructive">
          Unable to load visits.{" "}
          <Button size="sm" variant="link" onClick={() => void q.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {q.isSuccess && !q.data.rows.length && (
        <p className="text-sm text-muted-foreground">
          {leadId ? "No visible visits for this customer." : "No visit suggestions."}
        </p>
      )}
      {!bounds.invalid &&
        !q.isError &&
        q.data?.rows.map((visit) => (
          <article
            key={visit.id}
            className="relative min-w-0 border-l-2 border-border pl-4 py-2 text-sm space-y-3 before:absolute before:-left-[5px] before:top-4 before:size-2 before:rounded-full before:bg-primary"
          >
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium [overflow-wrap:anywhere]">
                  {visit.status === "suggested"
                    ? "Possible GPS visit"
                    : visit.purpose || "Customer visit"}
                </p>
                <p className="text-xs text-muted-foreground">{dhakaTime(visit.arrived_at, true)}</p>
              </div>
              <span className="rounded-md bg-muted px-2 py-1 text-xs">
                {visit.status === "suggested"
                  ? "GPS suggested"
                  : visit.source === "gps"
                    ? "GPS-confirmed"
                    : "Manual"}
              </span>
            </header>
            <HistoryPerson person={people.get(visit.employee_id)} />
            <dl className="grid min-w-0 gap-2 sm:grid-cols-2">
              <HistoryField label="Arrival">{dhakaTime(visit.arrived_at, true)}</HistoryField>
              <HistoryField label="Departure">
                {visit.departed_at ? dhakaTime(visit.departed_at, true) : "Not recorded"}
              </HistoryField>
              <HistoryField label="Duration">
                {visitDuration(visit.arrived_at, visit.departed_at)}
              </HistoryField>
              <HistoryField label="Location">
                {visit.crm_customer_locations
                  ? [visit.crm_customer_locations.name, visit.crm_customer_locations.address]
                      .filter(Boolean)
                      .join(" · ")
                  : "Location unspecified"}
              </HistoryField>
              <HistoryField label="Purpose">{visit.purpose}</HistoryField>
              <HistoryField label="Outcome">{visit.outcome}</HistoryField>
              <HistoryField label="Next action">{visit.next_action}</HistoryField>
              <HistoryField label="Follow-up">
                {visit.follow_up_at ? dhakaTime(visit.follow_up_at, true) : null}
              </HistoryField>
              <div className="sm:col-span-2">
                <HistoryField label="Meeting notes">{visit.meeting_notes}</HistoryField>
              </div>
            </dl>
            {visit.status === "suggested" &&
              visit.employee_id === me.id &&
              (canRecord || !leadId) && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      resetFields();
                      setEditing(visit);
                    }}
                  >
                    Review
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void record(visit.lead_id, visit.location_id, visit.id, { action: "dismiss" })
                    }
                  >
                    Dismiss
                  </Button>
                  {!leadId && (
                    <Button asChild size="sm" variant="link">
                      <Link to="/leads/$leadId" params={{ leadId: visit.lead_id }}>
                        Open customer
                      </Link>
                    </Button>
                  )}
                </div>
              )}
          </article>
        ))}
      {!bounds.invalid && !q.isError && q.data && (q.data.count > 15 || page > 0) && (
        <HistoryPagination page={page} count={q.data.count} size={15} setPage={setPage} />
      )}
      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setEditing(null);
            onRecordClosed?.();
          }
        }}
      >
        <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{suggestion ? "Review GPS visit" : "Record customer visit"}</DialogTitle>
            <DialogDescription>
              Times use Asia/Dhaka. Confirm the location and visit details before saving.
            </DialogDescription>
          </DialogHeader>
          <form className="grid min-w-0 gap-3" onSubmit={save}>
            <div className="rounded-md bg-muted/50 p-2 text-sm">
              <p className="font-medium break-words">
                {customer.data?.lead?.company_name ||
                  customer.data?.lead?.name ||
                  "Selected customer"}
              </p>
              <p className="text-xs text-muted-foreground">
                Recorded by {personName(people.get(me.id))}
              </p>
            </div>
            {!suggestion && (
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
                <Button
                  type="button"
                  variant={!historical ? "default" : "ghost"}
                  aria-pressed={!historical}
                  onClick={() => {
                    setHistorical(false);
                    setReason("");
                  }}
                >
                  Current visit
                </Button>
                <Button
                  type="button"
                  variant={historical ? "default" : "ghost"}
                  aria-pressed={historical}
                  onClick={() => setHistorical(true)}
                >
                  Historical visit
                </Button>
              </div>
            )}
            {suggestion && (
              <p className="rounded bg-muted p-2 text-sm">
                GPS detected · Arrived {dhakaTime(suggestion.arrived_at, true)}
                {suggestion.departed_at
                  ? ` · Departed ${dhakaTime(suggestion.departed_at, true)}`
                  : " · Departure not recorded"}
              </p>
            )}
            {suggestion && (suggestion.possible_location_count ?? 0) > 1 && (
              <p className="rounded border p-2 text-sm">
                Several registered locations were nearby. Verify the suggested customer before
                confirming.
              </p>
            )}
            {suggestion && !!alternatives.data?.length ? (
              <FormField label="Customer location">
                <select
                  name="candidate_location_id"
                  className={compactSelect}
                  value={selectedLocation}
                  onChange={(event) => setVisitLocation(event.target.value)}
                  required
                >
                  {alternatives.data.map((choice) => (
                    <option key={choice.location_id} value={choice.location_id}>
                      {choice.customer} · {choice.location}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : (
              <FormField label="Location">
                <select
                  name="location_id"
                  disabled={!!suggestion}
                  className={compactSelect}
                  value={selectedLocation}
                  onChange={(event) => setVisitLocation(event.target.value)}
                >
                  <option value="">Unspecified</option>
                  {locations.data
                    ?.filter((l) => l.active)
                    .map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                </select>
              </FormField>
            )}
            {!suggestion && (
              <>
                {!historical && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="justify-start"
                    onClick={() => setTiming((v) => !v)}
                  >
                    {timing ? "Use current recording time" : "Edit visit timing"}
                  </Button>
                )}
                {!historical && !timing && (
                  <p className="text-xs text-muted-foreground">
                    The current recording time will be saved. No departure or duration will be
                    assumed.
                  </p>
                )}
                {(historical || timing) && (
                  <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                    <FormField label="Arrival date and time">
                      <Input
                        className="min-w-0"
                        name="arrived_at"
                        value={arrivalInput}
                        onChange={(event) => setArrivalInput(event.target.value)}
                        type="datetime-local"
                        required={historical}
                      />
                    </FormField>
                    <FormField label="Departure (if known)">
                      <Input className="min-w-0" name="departed_at" type="datetime-local" />
                    </FormField>
                  </div>
                )}
                {historical && (
                  <>
                    <FormField label="Reason for historical entry">
                      <select
                        className={compactSelect}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        required
                      >
                        <option value="">Select reason</option>
                        {[
                          "Forgot to record",
                          "GPS unavailable",
                          "Internet unavailable",
                          "Device issue",
                          "Other",
                        ].map((r) => (
                          <option key={r}>{r}</option>
                        ))}
                      </select>
                    </FormField>
                    {reason === "Other" && (
                      <FormField label="Explain reason">
                        <Input name="historical_reason" required />
                      </FormField>
                    )}
                  </>
                )}
              </>
            )}
            <VisitPurposeSelect value={purpose} onChange={setPurpose} />
            {scheduledPurpose && purposeOverride === null && (
              <p className="text-xs text-muted-foreground">
                Purpose filled from your matching scheduled visit.
              </p>
            )}
            <FormField label="Outcome">
              <select
                name="outcome"
                className={compactSelect}
                required
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
              >
                <option value="">Select an outcome</option>
                {visitOutcomes.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            </FormField>
            <FormField label="Next action">
              <select
                name="next_action"
                className={compactSelect}
                value={nextAction}
                onChange={(e) => setNextAction(e.target.value)}
              >
                <option value="">No follow-up</option>
                {visitActions.map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </FormField>
            {followUp && (
              <>
                <FormField label="Next follow-up">
                  <Input name="follow_up_at" type="datetime-local" />
                </FormField>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="create_follow_up_task" /> Create a linked follow-up
                  task
                </label>
              </>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-start"
              aria-expanded={notesOpen || needsNotes}
              onClick={() => setNotesOpen((v) => !v)}
            >
              Additional notes {notesOpen || needsNotes ? "−" : "+"}
            </Button>
            <div hidden={!notesOpen && !needsNotes}>
              <FormField label="Visit notes">
                <Textarea name="meeting_notes" rows={2} required={needsNotes} />
              </FormField>
            </div>
            <p className="text-xs text-muted-foreground">
              A matching scheduled visit task is completed automatically after confirmation.
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="add_completed_task" /> Add a completed task if no
              scheduled visit matches
            </label>
            <div className="sticky bottom-0 z-10 border-t bg-background py-2">
              <Button disabled={busy} type="submit" className="w-full">
                {busy ? "Confirming…" : "Confirm visit"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
