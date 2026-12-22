import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Blocks,
  BriefcaseBusiness,
  Cog,
  Construction,
  Factory,
  Layers,
  Pipette,
} from "lucide-react";
import { useMe } from "@/hooks/use-me";
import { personName, usePeopleMap } from "@/hooks/use-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  catalogUnits,
  crmRpc,
  crmTable,
  dhakaDate,
  type Delivery,
  type Product,
  type ProductCategory,
  type Sale,
  type SaleItem,
  type SalesState,
} from "@/lib/customer-workflows";
import { compactSelect, FormField } from "./customer-workspace";
import { Lookup, OrderEditor, SaleDetails } from "./sales-editors";
import { statusLabel, useWorkflowMutation } from "@/hooks/use-sales-workflow";
import { SalesDocuments } from "./sales-documents";

const icons = {
  pipe: Pipette,
  construction: Construction,
  blocks: Blocks,
  layers: Layers,
  factory: Factory,
  cog: Cog,
  briefcase: BriefcaseBusiness,
};
type Quantities = {
  unit: string;
  ordered: string;
  delivered: string;
  historical: string;
  supplied: string;
  remaining: string;
};
type ProductQuantity = Quantities & {
  product_id: string;
  product_name: string;
  product_code: string;
  specifications: Record<string, string>;
};
type SupplyCategory = {
  category_id: string | null;
  category_name: string;
  icon: string | null;
  product_count: number;
  delivery_count: number;
  totals: Quantities[];
  products: ProductQuantity[];
};
export type HistoricalLine = {
  id: string;
  category_id: string;
  category_name: string;
  product_id: string;
  product_code: string;
  product_name: string;
  unit: string;
  quantity: number | string;
  specifications: Record<string, string>;
};
export type HistoricalSupply = {
  id: string;
  lead_id: string;
  project_id: string | null;
  recorded_by: string;
  team_id: string | null;
  status: SalesState;
  supplied_on: string;
  reference: string | null;
  remarks: string | null;
  decision_reason: string | null;
  updated_at: string;
  import_key: string | null;
  crm_historical_supply_items: HistoricalLine[];
};
type NamedCustomer = { id: string; label: string };
type SupplyMode = "sale" | "delivery" | "historical";

function useSalesCatalog(enabled = true) {
  const products = useQuery({
    queryKey: ["crm-products"],
    enabled,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_products").select("*").order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as Product[];
    },
  });
  const categories = useQuery({
    queryKey: ["crm-categories"],
    enabled,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_product_categories")
        .select("*")
        .order("display_order")
        .order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as ProductCategory[];
    },
  });
  return { products, categories };
}

function QuantityRow({ value }: { value: Quantities }) {
  return (
    <p className="text-xs text-muted-foreground">
      {value.ordered} {value.unit} ordered · {value.delivered} delivered · {value.historical}{" "}
      historical · {value.supplied} supplied · {value.remaining} remaining
    </p>
  );
}

export function CustomerSupplies({
  leadId,
  name,
  canContribute,
  initialMode,
}: {
  leadId: string;
  name: string;
  canContribute: boolean;
  initialMode?: SupplyMode;
}) {
  const [mode, setMode] = useState<SupplyMode | null>(initialMode ?? null);
  const [manage, setManage] = useState(false);
  const [savedOrder, setSavedOrder] = useState("");
  const me = useMe();
  const people = usePeopleMap();
  const q = useQuery({
    queryKey: ["crm-supply-totals", leadId],
    queryFn: () => crmRpc<SupplyCategory[]>("crm_customer_supply_totals", { _lead: leadId }),
  });
  const { products, categories } = useSalesCatalog(!!mode || manage);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canContribute && (
          <>
            <Button size="sm" variant="outline" onClick={() => setMode("sale")}>
              Add Sales Order
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode("delivery")}>
              Add Delivery
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode("historical")}>
              Record Historical Supply
            </Button>
          </>
        )}
        <Button size="sm" variant="ghost" onClick={() => setManage(!manage)} aria-expanded={manage}>
          Historical supply records
        </Button>
      </div>
      {q.isError && (
        <p role="alert" className="text-sm text-destructive">
          {q.error.message}
        </p>
      )}
      {q.isPending && <p className="text-sm text-muted-foreground">Loading supplies…</p>}
      {q.isSuccess && !q.data.length && (
        <p className="rounded-md border p-3 text-sm text-muted-foreground">
          No confirmed orders or supplies for this customer yet.
        </p>
      )}
      {q.data?.map((group) => (
        <SupplyGroup
          key={`${group.category_id}-${group.category_name}`}
          group={group}
          leadId={leadId}
        />
      ))}
      {manage && (
        <HistoricalSupplyRecords
          leadId={leadId}
          products={products.data ?? []}
          categories={categories.data ?? []}
        />
      )}
      {mode === "sale" && (
        <OrderEditor
          sale={null}
          customer={leadId}
          customers={[{ id: leadId, label: name }]}
          products={products.data ?? []}
          categories={categories.data ?? []}
          employees={[...people.values()]
            .filter(
              (person) =>
                person.status === "active" &&
                (me.isOwner ||
                  me.managedTeamIds.includes(person.primary_team_id ?? "") ||
                  person.id === me.id),
            )
            .map((person) => ({
              id: person.id,
              label: personName(person) + " · " + (person.email ?? person.id),
            }))}
          close={() => setMode(null)}
          onSaved={(id) => {
            setSavedOrder(id);
            setMode(null);
          }}
        />
      )}
      {savedOrder && (
        <CustomerOrderDialog
          leadId={leadId}
          initialOrder={savedOrder}
          close={() => setSavedOrder("")}
        />
      )}
      {mode === "delivery" && (
        <CustomerOrderDialog leadId={leadId} forDelivery close={() => setMode(null)} />
      )}
      {mode === "historical" && (
        <HistoricalSupplyEditor
          lead={{ id: leadId, label: name }}
          products={products.data ?? []}
          categories={categories.data ?? []}
          close={() => setMode(null)}
          saved={() => {
            setMode(null);
            setManage(true);
          }}
        />
      )}
    </div>
  );
}

function SupplyGroup({ group, leadId }: { group: SupplyCategory; leadId: string }) {
  const [open, setOpen] = useState(false);
  const Icon = icons[group.icon as keyof typeof icons] ?? Blocks;
  return (
    <details
      className="rounded-md border p-2.5"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer">
        <span className="inline-flex flex-wrap items-center gap-2 align-middle text-sm">
          <Icon className="size-4 text-muted-foreground" />
          <strong>{group.category_name}</strong>
          <span className="text-xs text-muted-foreground">
            {group.product_count} products · {group.delivery_count} confirmed deliveries
          </span>
          {group.totals.some((row) => Number(row.historical) > 0) && (
            <span className="rounded bg-muted px-1.5 text-xs">Historical supply</span>
          )}
        </span>
      </summary>
      <div className="space-y-1 pt-2">
        {group.totals.map((total) => (
          <QuantityRow key={total.unit} value={total} />
        ))}
      </div>
      {open && (
        <div className="mt-2 divide-y border-t">
          {group.products.map((item) => (
            <details
              className="py-2"
              key={`${item.product_id}/${item.product_name}/${item.product_code}/${item.unit}/${JSON.stringify(item.specifications)}`}
            >
              <summary className="cursor-pointer text-sm">
                {item.product_name} · {item.unit} · {item.supplied} supplied
              </summary>
              <QuantityRow value={item} />
              {!!Object.keys(item.specifications).length && (
                <p className="text-xs">
                  {Object.entries(item.specifications)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(" · ")}
                </p>
              )}
            </details>
          ))}
          <SupplyDeliveryHistory group={group} leadId={leadId} />
          {group.category_id && group.totals.some((total) => Number(total.historical) > 0) && (
            <HistoricalCategoryHistory leadId={leadId} category={group.category_id} />
          )}
        </div>
      )}
    </details>
  );
}

function SupplyDeliveryHistory({ group, leadId }: { group: SupplyCategory; leadId: string }) {
  const [expanded, setExpanded] = useState("");
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["crm-deliveries", "category", leadId, group.category_id, group.category_name, page],
    queryFn: async () => {
      let q = crmTable("crm_deliveries")
        .select(
          "*,crm_sales_orders!inner(lead_id,status),lines:crm_delivery_items!inner(quantity,crm_sales_items!inner(category_id,category_name,product_name,unit))",
          { count: "exact" },
        )
        .eq("crm_sales_orders.lead_id", leadId)
        .eq("crm_sales_orders.status", "confirmed")
        .eq("status", "confirmed")
        .order("delivered_on", { ascending: false })
        .order("id");
      q = group.category_id
        ? q.eq("lines.crm_sales_items.category_id", group.category_id)
        : q
            .is("lines.crm_sales_items.category_id", null)
            .eq("lines.crm_sales_items.category_name", group.category_name);
      const { data, error, count } = await q.range(page * 10, page * 10 + 9);
      if (error) throw new Error(error.message);
      return {
        records: (data ?? []) as (Delivery & {
          lines: { quantity: string; crm_sales_items: Pick<SaleItem, "product_name" | "unit"> }[];
        })[],
        count: count ?? 0,
      };
    },
  });
  if (q.isError)
    return (
      <p role="alert" className="text-xs">
        {q.error.message}
      </p>
    );
  if (!q.data) return <p className="text-xs text-muted-foreground">Loading delivery history…</p>;
  return (
    <div className="py-2">
      {q.data?.records.map((d) => (
        <details
          key={d.id}
          onToggle={(event) => {
            if (event.currentTarget.open) setExpanded(d.id);
            else setExpanded((old) => (old === d.id ? "" : old));
          }}
          className="py-1 text-sm"
        >
          <summary className="cursor-pointer">
            Delivery {d.delivery_number} · {d.delivered_on}
            {d.reference ? ` · ${d.reference}` : ""}
          </summary>
          {d.lines.map((item, index) => (
            <p key={index} className="text-xs">
              {item.crm_sales_items.product_name} · {item.quantity} {item.crm_sales_items.unit}
            </p>
          ))}
          {d.remarks && <p>{d.remarks}</p>}
          <Link
            to="/sales"
            search={{ order: d.order_id, customer: leadId }}
            className="text-primary"
          >
            Related sales order
          </Link>
          {expanded === d.id && (
            <SalesDocuments order={d.order_id} delivery={d.id} allowUpload={false} />
          )}
        </details>
      ))}
      {q.data.count > 10 && (
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={(page + 1) * 10 >= q.data.count}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

function HistoricalCategoryHistory({ leadId, category }: { leadId: string; category: string }) {
  const [details, setDetails] = useState("");
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["crm-historical-supplies", "category", leadId, category, page],
    queryFn: async () => {
      const { data, count, error } = await crmTable("crm_historical_supplies")
        .select("*,crm_historical_supply_items!inner(*)", { count: "exact" })
        .eq("lead_id", leadId)
        .eq("status", "confirmed")
        .eq("crm_historical_supply_items.category_id", category)
        .order("supplied_on", { ascending: false })
        .order("id")
        .range(page * 10, page * 10 + 9);
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as HistoricalSupply[], count: count ?? 0 };
    },
  });
  return (
    <div className="py-2 text-sm">
      {q.isError && <p role="alert">{q.error.message}</p>}
      {q.data?.rows.map((record) => (
        <details
          key={record.id}
          className="py-1"
          onToggle={(event) => {
            if (event.currentTarget.open) setDetails(record.id);
            else setDetails((old) => (old === record.id ? "" : old));
          }}
        >
          <summary className="cursor-pointer">
            Historical supply · {record.supplied_on}
            {record.reference ? ` · ${record.reference}` : ""}
          </summary>
          {record.crm_historical_supply_items.map((line) => (
            <p className="text-xs" key={line.id}>
              {line.product_name} · {line.quantity} {line.unit}
            </p>
          ))}
          {record.remarks && <p>{record.remarks}</p>}
          {details === record.id && (
            <SalesDocuments record={{ kind: "historical", id: record.id }} allowUpload={false} />
          )}
        </details>
      ))}
      {!!q.data && q.data.count > 10 && (
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous supplies
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={(page + 1) * 10 >= q.data.count}
            onClick={() => setPage(page + 1)}
          >
            Next supplies
          </Button>
        </div>
      )}
    </div>
  );
}

function CustomerOrderDialog({
  leadId,
  initialOrder,
  forDelivery = false,
  close,
}: {
  leadId: string;
  initialOrder?: string;
  forDelivery?: boolean;
  close: () => void;
}) {
  const [chosen, setChosen] = useState(initialOrder ?? "");
  const orders = useQuery({
    queryKey: ["crm-sales", "customer-dialog", leadId, initialOrder],
    queryFn: async () => {
      let query = crmTable("crm_sales_orders")
        .select("*")
        .eq("lead_id", leadId)
        .order("ordered_on", { ascending: false })
        .order("id");
      query = initialOrder ? query.eq("id", initialOrder) : query.eq("status", "confirmed");
      const rows: Sale[] = [];
      for (let offset = 0; ; offset += 250) {
        const { data, error } = await query.range(offset, offset + 249);
        if (error) throw new Error(error.message);
        rows.push(...((data ?? []) as Sale[]));
        if ((data ?? []).length < 250) return rows;
      }
    },
  });
  const active = orders.data?.find((entry) => entry.id === chosen);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{forDelivery ? "Add delivery" : "Sales order"}</DialogTitle>
          <DialogDescription>
            {forDelivery
              ? "Select a confirmed order for this customer."
              : "Review and submit this order."}
          </DialogDescription>
        </DialogHeader>
        {orders.isError && <p role="alert">{orders.error.message}</p>}
        {orders.isPending && <p>Loading orders…</p>}
        {forDelivery && !!orders.data?.length && (
          <FormField label="Confirmed order">
            <select
              className={compactSelect}
              value={chosen}
              onChange={(event) => setChosen(event.target.value)}
            >
              <option value="">Choose an order</option>
              {orders.data.map((order) => (
                <option key={order.id} value={order.id}>
                  S-{order.sales_number} · {order.ordered_on} · {order.reference ?? ""}
                </option>
              ))}
            </select>
          </FormField>
        )}
        {orders.isSuccess && !orders.data.length && <p>No eligible orders.</p>}
        {active && (
          <SaleDetails
            key={active.id}
            sale={active}
            edit={close}
            deliveriesOnly={forDelivery}
            startDelivery={forDelivery}
            hideEdit
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function HistoricalSupplyRecords({
  leadId,
  customers,
  products,
  categories,
}: {
  leadId?: string;
  customers?: NamedCustomer[];
  products: Product[];
  categories: ProductCategory[];
}) {
  const me = useMe();
  const people = usePeopleMap();
  const [editing, setEditing] = useState<HistoricalSupply | null>(null);
  const [open, setOpen] = useState("");
  const [page, setPage] = useState(0);
  const [decision, setDecision] = useState<{ id: string; action: string } | null>(null);
  const { busy, run } = useWorkflowMutation();
  const q = useQuery({
    queryKey: ["crm-historical-supplies", leadId, page],
    queryFn: async () => {
      let query = crmTable("crm_historical_supplies")
        .select("*,crm_historical_supply_items(*)", { count: "exact" })
        .order("supplied_on", { ascending: false })
        .order("id");
      if (leadId) query = query.eq("lead_id", leadId);
      const { data, error, count } = await query.range(page * 15, page * 15 + 14);
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as HistoricalSupply[], count: count ?? 0 };
    },
  });
  const transition = (id: string, action: string, reason?: string) =>
    void run(
      "crm_transition_historical_supply",
      { _id: id, _action: action, _reason: reason ?? null },
      () => setDecision(null),
    );
  return (
    <div className="space-y-2 text-sm">
      {q.isError && <p role="alert">{q.error.message}</p>}
      {q.isPending && <p>Loading historical supplies…</p>}
      {q.isSuccess && !q.data.rows.length && (
        <p className="text-muted-foreground">No visible historical supply records.</p>
      )}
      {q.data?.rows.map((record) => {
        const approver =
          me.isOwner ||
          (me.isManager &&
            (me.managedTeamIds.includes(record.team_id ?? "") ||
              me.managedTeamIds.includes(people.get(record.recorded_by)?.primary_team_id ?? "")));
        const editable =
          (record.recorded_by === me.id || approver) &&
          ["draft", "returned"].includes(record.status);
        const customer = customers?.find((item) => item.id === record.lead_id);
        return (
          <details
            key={record.id}
            className="rounded-md border p-2"
            onToggle={(event) => {
              if (event.currentTarget.open) setOpen(record.id);
              else setOpen((old) => (old === record.id ? "" : old));
            }}
          >
            <summary className="cursor-pointer">
              {customer ? `${customer.label} · ` : ""}
              {record.supplied_on} · {record.reference || "Historical supply"} ·{" "}
              {statusLabel[record.status]}
            </summary>
            <p className="text-xs text-muted-foreground">
              Recorded by {personName(people.get(record.recorded_by))}
            </p>
            {record.crm_historical_supply_items.map((line) => (
              <p key={line.id}>
                {line.category_name} · {line.product_name} · {line.quantity} {line.unit}
              </p>
            ))}
            <p>{record.remarks}</p>
            {record.decision_reason && <p>Decision: {record.decision_reason}</p>}
            {open === record.id && (
              <SalesDocuments
                record={{ kind: "historical", id: record.id }}
                allowUpload={editable}
              />
            )}
            <div className="flex flex-wrap gap-2 py-2">
              {editable && (
                <>
                  <Button variant="outline" size="sm" onClick={() => setEditing(record)}>
                    Edit
                  </Button>
                  <Button disabled={busy} size="sm" onClick={() => transition(record.id, "submit")}>
                    Submit
                  </Button>
                </>
              )}
              {approver && record.status === "submitted" && (
                <>
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => transition(record.id, "confirm")}
                  >
                    Confirm
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setDecision({ id: record.id, action: "return" })}
                  >
                    Return
                  </Button>
                </>
              )}
              {approver && record.status !== "cancelled" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDecision({ id: record.id, action: "cancel" })}
                >
                  Cancel supply
                </Button>
              )}
            </div>
            {decision?.id === record.id && (
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  transition(
                    record.id,
                    decision.action,
                    String(new FormData(event.currentTarget).get("reason")),
                  );
                }}
              >
                <Input name="reason" aria-label="Decision reason" required maxLength={2000} />
                <Button disabled={busy} size="sm">
                  {decision.action === "return" ? "Return record" : "Confirm cancellation"}
                </Button>
              </form>
            )}
          </details>
        );
      })}
      {!!q.data && q.data.count > 15 && (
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
      {editing && (
        <HistoricalSupplyEditor
          lead={
            customers?.find((item) => item.id === editing.lead_id) ?? {
              id: editing.lead_id,
              label: "Customer",
            }
          }
          products={products}
          categories={categories}
          existing={editing}
          close={() => setEditing(null)}
          saved={() => setEditing(null)}
        />
      )}
    </div>
  );
}

type InputLine = {
  key: string;
  product: string;
  unit: string;
  specifications: Record<string, string>;
  quantity: string;
};
const emptyLine = (): InputLine => ({
  key: crypto.randomUUID(),
  product: "",
  unit: "",
  specifications: {},
  quantity: "",
});
function HistoricalSupplyEditor({
  lead,
  existing,
  products,
  categories,
  close,
  saved,
}: {
  lead: NamedCustomer;
  existing?: HistoricalSupply;
  products: Product[];
  categories: ProductCategory[];
  close: () => void;
  saved: () => void;
}) {
  const [request] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState<InputLine[]>(
    () =>
      existing?.crm_historical_supply_items.map((item) => ({
        key: item.id,
        product: item.product_id,
        unit: item.unit,
        specifications: item.specifications,
        quantity: String(item.quantity),
      })) ?? [emptyLine()],
  );
  const { busy, run } = useWorkflowMutation();
  const projects = useQuery({
    queryKey: ["crm-historical-supplies", "project-directory"],
    queryFn: async () => {
      const rows: NamedCustomer[] = [];
      for (let offset = 0; ; offset += 250) {
        const { data, error } = await crmTable("leads")
          .select("id,name,company_name,lead_number")
          .is("deleted_at", null)
          .order("id")
          .range(offset, offset + 249);
        if (error) throw new Error(error.message);
        for (const item of data ?? [])
          rows.push({
            id: String(item["id"]),
            label: `${item["company_name"] || item["name"]} · L-${item["lead_number"]}`,
          });
        if ((data ?? []).length < 250) return rows;
      }
    },
  });
  const update = (key: string, data: Partial<InputLine>) =>
    setLines((old) => old.map((item) => (item.key === key ? { ...item, ...data } : item)));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void run(
      "crm_save_historical_supply",
      {
        _id: existing?.id ?? null,
        _lead: lead.id,
        _data: { ...data, request_id: request, expected_updated_at: existing?.updated_at ?? null },
        _items: lines.map((item) => ({
          product_id: item.product,
          quantity: item.quantity,
          unit: item.unit,
          specifications: item.specifications,
        })),
      },
      saved,
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {existing ? "Edit historical supply" : "Record historical supply"}
          </DialogTitle>
          <DialogDescription>
            {lead.label} · Save a draft and submit it for approval from Historical supply records.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label="Original supply date">
              <Input
                name="supplied_on"
                type="date"
                required
                max={dhakaDate()}
                defaultValue={existing?.supplied_on}
              />
            </FormField>
            <FormField label="Challan or delivery reference">
              <Input name="reference" maxLength={200} defaultValue={existing?.reference ?? ""} />
            </FormField>
          </div>
          <Lookup
            label="Associated project (optional)"
            name="project_id"
            options={projects.data ?? []}
            value={existing?.project_id ?? ""}
          />
          {lines.map((line) => {
            const product = products.find((item) => item.id === line.product);
            const category = categories.find((item) => item.id === product?.category_id);
            const units = catalogUnits(product, category);
            const options = products
              .filter(
                (item) =>
                  item.id === line.product ||
                  (item.active &&
                    categories.find((c) => c.id === item.category_id)?.active !== false),
              )
              .map((item) => ({
                id: item.id,
                label: `${categories.find((c) => c.id === item.category_id)?.name ?? "Product"} · ${item.code} · ${item.name}`,
              }));
            return (
              <div key={line.key} className="grid gap-2 rounded-md border p-2">
                <Lookup
                  label="Category and product"
                  options={options}
                  value={line.product}
                  required
                  onChange={(id) => {
                    const selected = products.find((item) => item.id === id);
                    const allowed = catalogUnits(
                      selected,
                      categories.find((c) => c.id === selected?.category_id),
                    );
                    update(line.key, {
                      product: id,
                      unit:
                        selected && allowed.includes(selected.default_unit)
                          ? selected.default_unit
                          : (allowed[0] ?? ""),
                      specifications: selected?.specifications ?? {},
                    });
                  }}
                />
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Unit">
                    <select
                      className={compactSelect}
                      value={line.unit}
                      required
                      onChange={(event) => update(line.key, { unit: event.target.value })}
                    >
                      <option value="">Choose unit</option>
                      {units.map((unit) => (
                        <option key={unit}>{unit}</option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Supplied quantity">
                    <Input
                      type="number"
                      min="0.000001"
                      max="999999999999.999999"
                      step="0.000001"
                      inputMode="decimal"
                      required
                      value={line.quantity}
                      onChange={(event) => update(line.key, { quantity: event.target.value })}
                    />
                  </FormField>
                </div>
                {category?.specification_keys.map((key) => (
                  <FormField label={key} key={key}>
                    <Input
                      value={line.specifications[key] ?? ""}
                      onChange={(event) =>
                        update(line.key, {
                          specifications: { ...line.specifications, [key]: event.target.value },
                        })
                      }
                    />
                  </FormField>
                ))}
                {lines.length > 1 && (
                  <Button
                    variant="ghost"
                    type="button"
                    size="sm"
                    onClick={() =>
                      setLines((items) => items.filter((item) => item.key !== line.key))
                    }
                  >
                    Remove item
                  </Button>
                )}
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setLines((items) => [...items, emptyLine()])}
          >
            Add product
          </Button>
          <FormField label="Remarks">
            <Textarea name="remarks" maxLength={5000} defaultValue={existing?.remarks ?? ""} />
          </FormField>
          <Button disabled={busy}>Save draft</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
