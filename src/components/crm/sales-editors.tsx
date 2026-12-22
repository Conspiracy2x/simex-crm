import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { statusLabel, useWorkflowMutation } from "@/hooks/use-sales-workflow";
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
import { compactSelect, FormField } from "./customer-workspace";
import { SalesDocuments } from "./sales-documents";
import {
  catalogUnits,
  crmRpc,
  crmTable,
  dhakaDate,
  dhakaTime,
  type Sale,
  type SaleItem,
  type Product,
  type ProductCategory,
  type Delivery,
  type DeliveryItem,
} from "@/lib/customer-workflows";
import { securedMoney } from "@/lib/secured-money";

export type Choice = { id: string; label: string };

export function Lookup({
  label,
  name,
  options,
  value,
  required,
  onChange,
}: {
  label: string;
  name?: string;
  options: Choice[];
  value?: string;
  required?: boolean;
  onChange?: (id: string) => void;
}) {
  const listId = useId();
  const [text, setText] = useState(() => options.find((o) => o.id === value)?.label ?? "");
  const [selected, setSelected] = useState(value ?? "");
  useEffect(() => {
    if (value && !text) setText(options.find((o) => o.id === value)?.label ?? "");
  }, [options, text, value]);
  return (
    <FormField label={label}>
      <Input
        list={listId}
        value={text}
        required={required}
        onChange={(e) => {
          const typed = e.target.value;
          const match = options.find((o) => o.label === typed);
          e.target.setCustomValidity(typed && !match ? "Select a matching entry" : "");
          setText(typed);
          setSelected(match?.id ?? "");
          onChange?.(match?.id ?? "");
        }}
      />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o.id} value={o.label} />
        ))}
      </datalist>
      {name && <input type="hidden" name={name} value={selected} />}
    </FormField>
  );
}

function useOrderItems(order: string | undefined) {
  return useQuery({
    queryKey: ["crm-sales", "items", order],
    enabled: !!order,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_sales_items")
        .select("*")
        .eq("order_id", order!)
        .order("id");
      if (error) throw error;
      return (data ?? []) as SaleItem[];
    },
  });
}
type ItemInput = {
  key: string;
  product_id: string;
  unit: string;
  quantity: string;
  unit_price: string;
  discount: string;
  specifications: Record<string, string>;
};
const blankItem = (): ItemInput => ({
  key: crypto.randomUUID(),
  product_id: "",
  unit: "",
  quantity: "",
  unit_price: "",
  discount: "",
  specifications: {},
});
export function OrderEditor({
  sale,
  customer,
  customers,
  products,
  categories,
  employees,
  close,
  onSaved,
}: {
  sale: Sale | null;
  customer: string;
  customers: Choice[];
  products: Product[];
  categories: ProductCategory[];
  employees: Choice[];
  close: () => void;
  onSaved: (id: string) => void;
}) {
  const me = useMe();
  const [requestId] = useState(() => crypto.randomUUID());
  const items = useOrderItems(sale?.id);
  const { busy, run } = useWorkflowMutation();
  const [lines, setLines] = useState<ItemInput[]>(() => [blankItem()]);
  useEffect(() => {
    if (items.data)
      setLines(
        items.data.map((i) => ({
          ...i,
          key: i.id,
          quantity: String(i.quantity),
          unit_price: String(i.unit_price),
          discount: String(i.discount),
        })),
      );
  }, [items.data]);
  const patch = (key: string, values: Partial<ItemInput>) =>
    setLines((prev) => prev.map((i) => (i.key === key ? { ...i, ...values } : i)));
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void run<string>(
      "crm_save_sale",
      {
        _id: sale?.id ?? null,
        _data: {
          ...Object.fromEntries(f),
          expected_updated_at: sale?.updated_at,
          request_id: sale ? null : requestId,
          employee_id: f.get("employee_id") || sale?.employee_id,
        },
        _items: lines.map(({ key, ...row }) => ({ ...row, discount: row.discount || "0" })),
      },
      onSaved,
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) close();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{sale ? "Edit sales order" : "Add sales order"}</DialogTitle>
          <DialogDescription>
            Enter quantities and unit prices in BDT. The server calculates confirmed totals.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={save}>
          <Lookup
            label="Customer"
            name="lead_id"
            options={customers}
            value={sale?.lead_id ?? customer}
            required
          />
          <Lookup
            label="Associated project"
            name="project_id"
            options={customers}
            value={sale?.project_id ?? ""}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label="Order date">
              <Input
                name="ordered_on"
                type="date"
                defaultValue={sale?.ordered_on ?? dhakaDate()}
                required
              />
            </FormField>
            <FormField label="Purchase or work order reference">
              <Input name="reference" defaultValue={sale?.reference ?? ""} />
            </FormField>
          </div>
          {(me.isOwner || me.isManager) && (
            <Lookup
              label="Responsible employee"
              name="employee_id"
              options={employees}
              value={sale?.employee_id ?? me.id}
              required
            />
          )}
          {lines.map((item, i) => {
            const product = products.find((p) => p.id === item.product_id);
            const units = catalogUnits(
              product,
              categories.find((c) => c.id === product?.category_id),
            );
            return (
              <fieldset key={item.key} className="grid gap-2 rounded-lg border p-3">
                <legend className="px-1 text-sm font-semibold">Item {i + 1}</legend>
                <Lookup
                  label="Product"
                  options={products
                    .filter(
                      (p) =>
                        p.active &&
                        categories.find((c) => c.id === p.category_id)?.active !== false,
                    )
                    .map((p) => ({ id: p.id, label: `${p.code} · ${p.name}` }))}
                  value={item.product_id}
                  required
                  onChange={(id) => {
                    const selected = products.find((p) => p.id === id);
                    const allowed = catalogUnits(
                      selected,
                      categories.find((c) => c.id === selected?.category_id),
                    );
                    patch(item.key, {
                      product_id: id,
                      unit:
                        selected && allowed.includes(selected.default_unit)
                          ? selected.default_unit
                          : (allowed[0] ?? ""),
                      specifications: {},
                    });
                  }}
                />
                <div className="grid grid-cols-2 gap-2">
                  <FormField label="Unit">
                    <select
                      value={item.unit}
                      required
                      className={compactSelect}
                      onChange={(e) => patch(item.key, { unit: e.target.value })}
                    >
                      <option value="">Select unit</option>
                      {units.map((unit) => (
                        <option key={unit}>{unit}</option>
                      ))}
                    </select>
                  </FormField>
                  <FormField label="Quantity">
                    <Input
                      type="number"
                      step="0.000001"
                      min="0.000001"
                      inputMode="decimal"
                      required
                      value={item.quantity}
                      onChange={(e) => patch(item.key, { quantity: e.target.value })}
                    />
                  </FormField>
                  <FormField label="Unit price in BDT">
                    <Input
                      type="number"
                      step="0.0001"
                      min="0"
                      inputMode="decimal"
                      required
                      value={item.unit_price}
                      onChange={(e) => patch(item.key, { unit_price: e.target.value })}
                    />
                  </FormField>
                  <FormField label="Discount in BDT">
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={item.discount}
                      onChange={(e) => patch(item.key, { discount: e.target.value })}
                    />
                  </FormField>
                </div>
                {categories
                  .find((c) => c.id === product?.category_id)
                  ?.specification_keys.map((key) => (
                    <FormField key={key} label={key}>
                      <Input
                        value={item.specifications[key] ?? ""}
                        placeholder={product?.specifications[key]}
                        onChange={(e) => {
                          const specifications = { ...item.specifications };
                          if (e.target.value) specifications[key] = e.target.value;
                          else delete specifications[key];
                          patch(item.key, { specifications });
                        }}
                      />
                    </FormField>
                  ))}
                {lines.length > 1 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setLines((prev) => prev.filter((row) => row.key !== item.key))}
                  >
                    Remove item
                  </Button>
                )}
              </fieldset>
            );
          })}
          <Button
            type="button"
            variant="outline"
            onClick={() => setLines((prev) => [...prev, blankItem()])}
          >
            Add item
          </Button>
          <FormField label="Remarks">
            <Textarea rows={2} name="remarks" defaultValue={sale?.remarks ?? ""} />
          </FormField>
          <Button type="submit" disabled={busy || (!!sale && !items.data)}>
            Save order
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SaleDetails({
  sale,
  edit,
  deliveriesOnly,
  startDelivery = false,
  hideEdit = false,
}: {
  sale: Sale;
  edit: () => void;
  deliveriesOnly: boolean;
  startDelivery?: boolean;
  hideEdit?: boolean;
}) {
  const me = useMe();
  const people = usePeopleMap();
  const manager =
    me.isOwner ||
    (me.isManager &&
      (me.managedTeamIds.includes(sale.team_id ?? "") ||
        me.managedTeamIds.includes(people.get(sale.employee_id)?.primary_team_id ?? "")));
  const items = useOrderItems(sale.id);
  const { busy, run } = useWorkflowMutation();
  const [action, setAction] = useState("");
  const [reason, setReason] = useState("");
  const [adding, setAdding] = useState<Delivery | "new" | null>(startDelivery ? "new" : null);
  const [deliveryRequest, setDeliveryRequest] = useState(() =>
    startDelivery ? crypto.randomUUID() : "",
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const history = useQuery({
    queryKey: ["crm-sales", "history", sale.id],
    enabled: historyOpen,
    queryFn: () =>
      crmRpc<
        {
          action: string;
          actor_id: string | null;
          created_at: string;
          details?: { reason?: string };
        }[]
      >("crm_sales_history", { _order: sale.id }),
  });

  const [deliveryAction, setDeliveryAction] = useState<{ id: string; action: string } | null>(null);
  const deliveries = useQuery({
    queryKey: ["crm-deliveries", sale.id],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_deliveries")
        .select("*,crm_delivery_items(*)")
        .eq("order_id", sale.id)
        .order("delivered_on", { ascending: false });
      if (error) throw error;
      return (data ?? []) as (Delivery & { crm_delivery_items: DeliveryItem[] })[];
    },
  });
  const suppliedQuantity = (itemId: string) =>
    deliveries.data
      ?.filter((d) => d.status === "confirmed")
      .flatMap((d) => d.crm_delivery_items)
      .filter((line) => line.order_item_id === itemId)
      .reduce((sum, line) => sum + Number(line.quantity), 0) ?? 0;
  const editable =
    (sale.status === "draft" || sale.status === "returned") &&
    (sale.created_by === me.id || manager) &&
    !deliveries.data?.length;
  const fulfillment = useQuery({
    queryKey: ["crm-deliveries", "fulfillment", sale.id],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_order_fulfillment")
        .select("delivery_status")
        .eq("order_id", sale.id)
        .single();
      if (error) throw error;
      return data as { delivery_status: string };
    },
  });
  return (
    <div className="space-y-3 text-sm">
      <p>
        {statusLabel[sale.status]} · {sale.ordered_on} · {securedMoney(String(sale.total))} ·{" "}
        {personName(people.get(sale.employee_id))}
      </p>
      {sale.reference && <p>Reference · {sale.reference}</p>}
      {sale.remarks && <p>{sale.remarks}</p>}
      {sale.decision_reason && <p>Decision reason · {sale.decision_reason}</p>}
      {sale.project_id && <p>Project linked</p>}
      <ul className="space-y-1">
        {items.data?.map((i) => {
          const supplied =
            deliveries.data
              ?.filter((d) => d.status === "confirmed")
              .flatMap((d) => d.crm_delivery_items)
              .filter((d) => d.order_item_id === i.id)
              .reduce((sum, d) => sum + Number(d.quantity), 0) ?? 0;
          return (
            <li key={i.id} className="rounded border p-2">
              <strong>{i.product_name}</strong> · {i.quantity} {i.unit} ·{" "}
              {securedMoney(String(i.line_total))}
              {Object.keys(i.specifications).length > 0 && (
                <p>
                  {Object.entries(i.specifications)
                    .map(([key, value]) => `${key} ${value}`)
                    .join(" · ")}
                </p>
              )}
              {sale.status === "confirmed" && (
                <p>
                  Supplied {supplied} · remaining{" "}
                  {Math.max(0, Math.round((Number(i.quantity) - supplied) * 1e6) / 1e6)} {i.unit}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {!deliveriesOnly && (
        <div className="flex flex-wrap gap-2">
          {editable && !hideEdit && (
            <Button size="sm" variant="outline" onClick={edit}>
              Edit order
            </Button>
          )}
          {editable && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run("crm_transition_sale", { _id: sale.id, _action: "submit" })}
            >
              Submit
            </Button>
          )}
          {manager && ["draft", "submitted", "returned"].includes(sale.status) && (
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void run("crm_transition_sale", { _id: sale.id, _action: "confirm" })}
            >
              Confirm order
            </Button>
          )}
          {manager && ["submitted", "confirmed"].includes(sale.status) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setAction("return");
                setReason("");
              }}
            >
              Return for correction
            </Button>
          )}
          {manager && sale.status !== "cancelled" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setAction("cancel");
                setReason("");
              }}
            >
              Cancel order
            </Button>
          )}
        </div>
      )}
      {action && (
        <form
          className="grid gap-2 rounded border p-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              "crm_transition_sale",
              { _id: sale.id, _action: action, _reason: reason },
              () => setAction(""),
            );
          }}
        >
          <FormField label={action === "return" ? "Reason for correction" : "Cancellation reason"}>
            <Input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              Save decision
            </Button>
            <Button variant="ghost" type="button" onClick={() => setAction("")}>
              Close
            </Button>
          </div>
        </form>
      )}
      <SalesDocuments
        order={sale.id}
        allowUpload={editable || (manager && sale.status !== "cancelled")}
      />
      <h3 className="font-semibold">
        Deliveries {fulfillment.data ? `· ${fulfillment.data.delivery_status}` : ""}
      </h3>
      {sale.status === "confirmed" && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setDeliveryRequest(crypto.randomUUID());
            setAdding("new");
          }}
        >
          Add delivery
        </Button>
      )}
      {deliveries.data?.map((delivery) => (
        <article key={delivery.id} className="space-y-2 rounded border p-2">
          <p>
            Delivery {delivery.delivery_number} · {delivery.delivered_on} ·{" "}
            {statusLabel[delivery.status]}
          </p>
          {delivery.reference && <p>Challan · {delivery.reference}</p>}
          <SalesDocuments
            order={sale.id}
            delivery={delivery.id}
            allowUpload={
              sale.status === "confirmed" &&
              (manager
                ? delivery.status !== "cancelled"
                : delivery.employee_id === me.id && ["draft", "returned"].includes(delivery.status))
            }
          />
          {delivery.decision_reason && <p>{delivery.decision_reason}</p>}
          <div className="flex flex-wrap gap-2">
            {["draft", "returned"].includes(delivery.status) &&
              (delivery.employee_id === me.id || manager) && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setAdding(delivery)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run("crm_transition_delivery", {
                        _order: sale.id,
                        _id: delivery.id,
                        _action: "submit",
                      })
                    }
                  >
                    Submit delivery
                  </Button>
                </>
              )}
            {manager && delivery.status === "submitted" && (
              <>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run("crm_transition_delivery", {
                      _order: sale.id,
                      _id: delivery.id,
                      _action: "confirm",
                    })
                  }
                >
                  Confirm delivery
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setDeliveryAction({ id: delivery.id, action: "return" });
                    setReason("");
                  }}
                >
                  Return
                </Button>
              </>
            )}
            {manager && delivery.status !== "cancelled" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setDeliveryAction({ id: delivery.id, action: "cancel" });
                  setReason("");
                }}
              >
                Cancel delivery
              </Button>
            )}
          </div>
          {deliveryAction?.id === delivery.id && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  "crm_transition_delivery",
                  {
                    _order: sale.id,
                    _id: delivery.id,
                    _action: deliveryAction.action,
                    _reason: reason,
                  },
                  () => setDeliveryAction(null),
                );
              }}
            >
              <FormField label="Decision reason">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} required />
              </FormField>
              <Button type="submit" disabled={busy}>
                Save decision
              </Button>
            </form>
          )}
        </article>
      ))}
      {adding && (
        <form
          key={adding === "new" ? "new" : adding.id}
          className="grid gap-3 rounded-lg border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const data = items.data?.flatMap((item) => {
              const quantity = f.get(item.id);
              return quantity ? [{ order_item_id: item.id, quantity }] : [];
            });
            void run(
              "crm_save_delivery",
              {
                _order: sale.id,
                _id: adding === "new" ? null : adding.id,
                _data: {
                  ...Object.fromEntries(f),
                  expected_updated_at: adding === "new" ? null : adding.updated_at,
                  request_id: adding === "new" ? deliveryRequest : null,
                },
                _items: data ?? [],
              },
              () => setAdding(null),
            );
          }}
        >
          <FormField label="Delivery date">
            <Input
              name="delivered_on"
              type="date"
              required
              defaultValue={adding === "new" ? dhakaDate() : adding.delivered_on}
            />
          </FormField>
          <FormField label="Challan reference">
            <Input
              name="reference"
              defaultValue={adding === "new" ? "" : (adding.reference ?? "")}
            />
          </FormField>
          {items.data?.map((item) => (
            <FormField
              key={item.id}
              label={`${item.product_name} · ${item.unit} · ordered ${item.quantity} · supplied ${suppliedQuantity(item.id)} · remaining ${Math.max(0, Math.round((Number(item.quantity) - suppliedQuantity(item.id)) * 1e6) / 1e6)}`}
            >
              <Input
                name={item.id}
                type="number"
                min="0.000001"
                step="0.000001"
                inputMode="decimal"
                defaultValue={
                  adding === "new"
                    ? ""
                    : deliveries.data
                        ?.find((d) => d.id === adding.id)
                        ?.crm_delivery_items.find((i) => i.order_item_id === item.id)?.quantity
                }
              />
            </FormField>
          ))}
          <FormField label="Remarks">
            <Textarea
              name="remarks"
              defaultValue={adding === "new" ? "" : (adding.remarks ?? "")}
            />
          </FormField>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              Save delivery
            </Button>
            <Button type="button" variant="outline" onClick={() => setAdding(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      <details
        className="rounded border p-2"
        onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
      >
        <summary className="cursor-pointer font-medium">Order and delivery history</summary>
        {history.isError && <p role="alert">{history.error.message}</p>}
        {history.isLoading && <p>Loading history…</p>}
        {history.data?.map((entry, i) => (
          <p key={i} className="py-1 text-xs">
            {dhakaTime(entry.created_at, true)} ·{" "}
            {entry.action.replace(/^sales[.]/, "").replaceAll("_", " ")} ·{" "}
            {personName(people.get(entry.actor_id ?? ""))}
            {entry.details?.reason ? ` · ${entry.details.reason}` : ""}
          </p>
        ))}
      </details>
    </div>
  );
}
