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
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { bdtMinorUnits, formatSecuredBdt, securedMoney } from "@/lib/secured-money";
import {
  crmRpc,
  crmTable,
  dhakaTime,
  type CustomerLocation,
  type CustomerVisit,
  type Sale,
  type SalesReport,
} from "@/lib/customer-workflows";

export const compactSelect = "h-10 w-full rounded-md border bg-background px-2 text-sm";

export function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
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
          if (!open && !busy) setEditing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{row ? "Edit location" : "Add location"}</DialogTitle>
            <DialogDescription>Register a physical location for this customer.</DialogDescription>
          </DialogHeader>
          <form key={row?.id ?? "new"} onSubmit={save} className="grid gap-3">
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
            <div className="grid gap-1.5 text-sm">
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
            <Button type="submit" disabled={busy}>
              Save location
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function CustomerVisits({ leadId, canRecord }: { leadId?: string; canRecord: boolean }) {
  const qc = useQueryClient();
  const people = usePeopleMap();
  const [editing, setEditing] = useState<CustomerVisit | "new" | null>(null);
  const [historical, setHistorical] = useState(false);
  const [visitRequest, setVisitRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["crm-visits", leadId, page],
    queryFn: async () => {
      let req = crmTable("crm_customer_visits")
        .select("*", { count: "exact" })
        .neq("status", "dismissed")
        .order("arrived_at", { ascending: false })
        .order("id");
      req = leadId ? req.eq("lead_id", leadId) : req.eq("status", "suggested");
      const { data, error, count } = await req.range(page * 15, page * 15 + 14);
      if (error) throw error;
      return { rows: (data ?? []) as CustomerVisit[], count: count ?? 0 };
    },
  });
  const suggestion = editing === "new" ? null : editing;
  const target = suggestion?.lead_id ?? leadId;
  const locations = useQuery({
    queryKey: ["crm-customer-locations", target],
    enabled: !!editing && !!target,
    queryFn: () => listLocations(target!),
  });
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || busy) return;
    const form = new FormData(event.currentTarget);
    await record(
      target,
      suggestion?.location_id ?? (String(form.get("location_id") || "") || null),
      suggestion?.id ?? null,
      {
        request_id: suggestion ? null : visitRequest,
        ...Object.fromEntries(form),
        historical,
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
      await qc.invalidateQueries({ queryKey: ["crm-visits"] });
      setEditing(null);
      toast.success(data["action"] === "dismiss" ? "Suggestion dismissed" : "Visit recorded");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {leadId && canRecord && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setHistorical(false);
            setVisitRequest(crypto.randomUUID());
            setEditing("new");
          }}
        >
          Record visit
        </Button>
      )}
      {q.isLoading && <p className="text-sm text-muted-foreground">Loading visits…</p>}
      {q.isError && (
        <p role="alert" className="text-sm text-destructive">
          {q.error.message}
        </p>
      )}
      {q.isSuccess && !q.data.rows.length && (
        <p className="text-sm text-muted-foreground">
          {leadId ? "No visible visits for this customer." : "No visit suggestions."}
        </p>
      )}
      {q.data?.rows.map((visit) => (
        <article key={visit.id} className="rounded-lg border p-3 text-sm">
          <p className="font-medium">
            {visit.status === "suggested"
              ? "Possible GPS visit"
              : visit.purpose || "Customer visit"}{" "}
            · {dhakaTime(visit.arrived_at, true)}
          </p>
          <p className="text-muted-foreground">
            {personName(people.get(visit.employee_id))} ·{" "}
            {visit.source === "gps" ? "GPS detected" : "Manually recorded"}
            {visit.departed_at
              ? ` · ${Math.round((Date.parse(visit.departed_at) - Date.parse(visit.arrived_at)) / 60000)} min`
              : ""}
          </p>
          {visit.meeting_notes && (
            <p className="whitespace-pre-wrap break-words">{visit.meeting_notes}</p>
          )}
          {visit.outcome && <p>Outcome · {visit.outcome}</p>}
          {visit.follow_up_at && <p>Follow-up · {dhakaTime(visit.follow_up_at, true)}</p>}
          {visit.status === "suggested" && (
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setHistorical(false);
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
      {q.data && q.data.count > 15 && (
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={(page + 1) * 15 >= q.data.count}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open && !busy) setEditing(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{suggestion ? "Review GPS visit" : "Record customer visit"}</DialogTitle>
            <DialogDescription>
              Times use Asia/Dhaka. Confirm the location and visit details before saving.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-3" onSubmit={save}>
            {suggestion && (suggestion.possible_location_count ?? 0) > 1 && (
              <p className="rounded border p-2 text-sm">
                Several registered locations were nearby. Verify the suggested customer before
                confirming.
              </p>
            )}
            <FormField label="Location">
              <select
                key={locations.data?.length ?? 0}
                name="location_id"
                disabled={!!suggestion}
                className={compactSelect}
                defaultValue={suggestion?.location_id ?? ""}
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
            {!suggestion && (
              <label className="text-sm">
                <input
                  type="checkbox"
                  checked={historical}
                  onChange={(e) => setHistorical(e.target.checked)}
                />{" "}
                Historical entry
              </label>
            )}
            {!suggestion && (
              <FormField label="Arrival">
                <Input name="arrived_at" type="datetime-local" required={historical} />
              </FormField>
            )}
            {!suggestion && (
              <FormField label="Departure">
                <Input name="departed_at" type="datetime-local" />
              </FormField>
            )}
            {historical && (
              <FormField label="Reason for historical entry">
                <Input name="historical_reason" required />
              </FormField>
            )}
            <FormField label="Purpose">
              <Input name="purpose" />
            </FormField>
            <FormField label="Meeting notes">
              <Textarea name="meeting_notes" rows={2} />
            </FormField>
            <FormField label="Outcome">
              <Input name="outcome" />
            </FormField>
            <FormField label="Next follow-up">
              <Input name="follow_up_at" type="datetime-local" />
            </FormField>
            <Button disabled={busy} type="submit">
              {suggestion ? "Confirm visit" : "Save visit"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function CustomerBusiness({
  leadId,
  projectValue,
  section,
  canAddSale = false,
}: {
  leadId: string;
  projectValue: number | null;
  canAddSale?: boolean;
  section: "overview" | "sales" | "deliveries" | "project";
}) {
  const report = useQuery({
    queryKey: ["crm-report", section === "project" ? "project" : "lead", leadId],
    queryFn: () =>
      crmRpc<SalesReport>("crm_sales_report", {
        _filter: { [section === "project" ? "project" : "lead"]: leadId },
      }),
  });
  const visits = useQuery({
    queryKey: ["crm-visits", leadId, "summary"],
    enabled: section === "overview",
    queryFn: async () => {
      const { data, error, count } = await crmTable("crm_customer_visits")
        .select("*", { count: "exact" })
        .eq("lead_id", leadId)
        .eq("status", "confirmed")
        .order("arrived_at", { ascending: false })
        .limit(1);
      if (error) throw error;
      return { visit: data?.[0] as CustomerVisit | undefined, count: count ?? 0 };
    },
  });
  const sales = useQuery({
    queryKey: ["crm-sales", leadId, "recent", section === "project"],
    enabled: section === "sales" || section === "overview" || section === "project",
    queryFn: async () => {
      const { data, error } = await crmTable("crm_sales_orders")
        .select("*")
        .eq(section === "project" ? "project_id" : "lead_id", leadId)
        .order("ordered_on", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data ?? []) as Sale[];
    },
  });
  const recentDeliveries = useQuery({
    queryKey: ["crm-deliveries", "customer", leadId],
    enabled: section === "overview" || section === "deliveries",
    queryFn: async () => {
      const { data, error } = await crmTable("crm_deliveries")
        .select(
          "id,order_id,delivery_number,delivered_on,reference,crm_sales_orders!inner(lead_id)",
        )
        .eq("crm_sales_orders.lead_id", leadId)
        .eq("status", "confirmed")
        .order("delivered_on", { ascending: false })
        .limit(5);
      if (error) throw error;
      return (data ?? []) as {
        id: string;
        order_id: string;
        delivery_number: number;
        delivered_on: string;
        reference: string | null;
      }[];
    },
  });
  const deliveriesList = recentDeliveries.data?.length ? (
    <ul className="divide-y rounded border">
      {recentDeliveries.data.map((d) => (
        <li key={d.id} className="flex flex-wrap justify-between gap-1 p-2 text-sm">
          <Link
            className="font-medium text-primary"
            to="/sales"
            search={{ order: d.order_id, customer: leadId }}
          >
            Delivery {d.delivery_number}
          </Link>
          <span>
            {d.delivered_on}
            {d.reference ? ` · ${d.reference}` : ""}
          </span>
        </li>
      ))}
    </ul>
  ) : null;
  const people = usePeopleMap();
  if (report.isError)
    return (
      <p role="alert" className="text-sm text-destructive">
        {report.error.message}
      </p>
    );
  if (!report.data)
    return <p className="text-sm text-muted-foreground">Loading customer totals…</p>;
  const metrics = report.data;
  if (section === "deliveries")
    return (
      <div className="space-y-2">
        {metrics.products.length ? (
          metrics.products.map((p) => (
            <p
              key={`${p.product_id}-${p.unit}-${p.product_name}`}
              className="rounded border p-2 text-sm"
            >
              {p.product_name} · {p.supplied} {p.unit} supplied · {p.remaining} remaining
            </p>
          ))
        ) : (
          <p className="text-sm text-muted-foreground">No confirmed sales to supply.</p>
        )}
        {deliveriesList}
      </div>
    );
  const activeSales = Number(metrics.total);
  const salesMinor = bdtMinorUnits(metrics.total);
  const projectMinor = projectValue === null ? null : bdtMinorUnits(String(projectValue));
  const remaining =
    projectMinor === null || salesMinor === null
      ? null
      : projectMinor > salesMinor
        ? projectMinor - salesMinor
        : 0n;
  return (
    <div className="space-y-2 text-sm">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded border p-2">
          Confirmed sales<strong className="block">{securedMoney(metrics.total)}</strong>
        </div>
        {section !== "project" && (
          <div className="rounded border p-2">
            This month<strong className="block">{securedMoney(metrics.month_total)}</strong>
          </div>
        )}
        {section === "project" && projectValue !== null && (
          <div className="rounded border p-2">
            Remaining project value
            <strong className="block">
              {remaining === null ? "—" : formatSecuredBdt(remaining)}
            </strong>
          </div>
        )}
        <div className="rounded border p-2">
          Confirmed orders<strong className="block">{metrics.orders}</strong>
        </div>
        {section === "overview" && (
          <div className="rounded border p-2">
            Confirmed visits<strong className="block">{visits.data?.count ?? "—"}</strong>
          </div>
        )}
      </div>
      {section === "project" && projectValue !== null && projectValue > 0 && (
        <p className={activeSales > projectValue ? "text-warning" : ""}>
          {((activeSales / projectValue) * 100).toFixed(1)}% sales conversion
          {activeSales > projectValue ? " · Confirmed sales exceed project value" : ""}
        </p>
      )}
      {visits.data?.visit && (
        <p>
          Last visit · {dhakaTime(visits.data.visit.arrived_at, true)} ·{" "}
          {personName(people.get(visits.data.visit.employee_id))}
        </p>
      )}
      {sales.data?.length ? (
        <ul className="divide-y rounded border">
          {sales.data.map((sale) => (
            <li key={sale.id} className="flex flex-wrap justify-between gap-1 px-2 py-1.5">
              <Link
                to="/sales"
                search={{ order: sale.id, customer: leadId }}
                className="font-medium text-primary"
              >
                Sale {sale.sales_number}
              </Link>
              <span>
                {sale.ordered_on} · {sale.status} · {securedMoney(String(sale.total))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {section === "overview" && deliveriesList}
      {canAddSale && (
        <Button size="sm" variant="outline" asChild>
          <Link to="/sales" search={{ customer: leadId, create: true }}>
            Add sale
          </Link>
        </Button>
      )}
      <Button size="sm" variant="outline" asChild>
        <Link to="/sales" search={{ customer: leadId }}>
          Open customer sales
        </Link>
      </Button>
    </div>
  );
}
