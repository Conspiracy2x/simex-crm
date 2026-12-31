import { personName, usePeopleMap } from "@/hooks/use-directory";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useMe } from "@/hooks/use-me";
import { useWorkflowMutation } from "@/hooks/use-sales-workflow";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { crmRpc, crmTable, dhakaTime } from "@/lib/customer-workflows";
import { formatQuantity } from "@/lib/quantity-format";
import { securedMoney } from "@/lib/secured-money";
import {
  salesFeedOptions,
  salesPageSize,
  salesStatuses,
  salesValue,
  type SalesItem,
  type SalesRecord,
} from "@/lib/sales-records";
import { CustomerLogo } from "./customer-logo";
import { SalesDocuments } from "./sales-documents";
import { AddSale } from "./sales-editors";
import { SalesOrderSection } from "./sales-order-document";
import { canEditSalesOrder, hasSalesOrder } from "@/lib/sales-order";

type Quantity = { unit: string; quantity: string };
type ProductSummary = {
  total: string;
  records: number;
  units: Quantity[];
  categories: {
    category_key: string;
    category: string;
    records: number;
    total: string | null;
    units: Quantity[];
  }[];
};

function quantities(units: Quantity[]) {
  return units.length
    ? units.map(({ unit, quantity }) => formatQuantity(quantity, unit)).join(" · ")
    : "—";
}

export function ProductsSold({
  leadId,
  name,
  canContribute,
}: {
  leadId: string;
  name: string;
  canContribute: boolean;
}) {
  const [open, setOpen] = useState("");
  const [add, setAdd] = useState(false);
  const summary = useQuery({
    queryKey: ["crm-sales", "products-sold", leadId],
    queryFn: () => crmRpc<ProductSummary>("crm_customer_products_sold", { _lead: leadId }),
  });
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">Approved sales</p>
          <p className="text-xl font-semibold tabular-nums">{securedMoney(summary.data?.total)}</p>
          {summary.data && (
            <p className="text-xs text-muted-foreground">
              {summary.data.records} records · {quantities(summary.data.units)}
            </p>
          )}
        </div>
        {canContribute && (
          <Button size="sm" onClick={() => setAdd(true)}>
            Add Sale
          </Button>
        )}
      </div>
      {summary.isPending && <p className="text-sm text-muted-foreground">Loading sales history…</p>}
      {summary.isError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load sales history.{" "}
          <button onClick={() => void summary.refetch()}>Retry</button>
        </p>
      )}
      {summary.data?.records === 0 && (
        <p className="text-sm text-muted-foreground">
          No sales or historical supplies recorded for this customer.
        </p>
      )}
      {summary.data?.categories.map((group) => (
        <details
          key={group.category_key}
          open={open === group.category_key}
          className="rounded-md border"
          onToggle={(event) => {
            const expanded = event.currentTarget.open;
            setOpen((previous) =>
              expanded ? group.category_key : previous === group.category_key ? "" : previous,
            );
          }}
        >
          <summary className="cursor-pointer px-3 py-2 text-sm">
            <span className="font-medium">{group.category}</span>
            <span className="ml-2 text-muted-foreground">
              {group.records} records · {quantities(group.units)} · {salesValue(group.total)}
            </span>
          </summary>
          {open === group.category_key && (
            <div className="border-t px-3 py-2">
              <SalesRecords
                filters={{ customer: leadId, category: group.category_key }}
                showCustomer={false}
              />
            </div>
          )}
        </details>
      ))}
      {add && <AddSale customer={{ id: leadId, label: name }} close={() => setAdd(false)} />}
    </div>
  );
}

export function SalesRecords({
  filters,
  showCustomer = true,
  initialRecord,
}: {
  filters: Record<string, string | boolean>;
  showCustomer?: boolean;
  initialRecord?: string;
}) {
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(initialRecord);
  const query = useQuery(salesFeedOptions(filters, page));
  const detail = useQuery({ ...salesFeedOptions({ id: selected ?? "" }, 0), enabled: !!selected });
  const record = detail.data?.rows[0];
  return (
    <div className="grid gap-2">
      {query.isPending && <p className="py-3 text-sm text-muted-foreground">Loading sales…</p>}
      {query.isError && (
        <p role="alert" className="py-3 text-sm text-destructive">
          Could not load sales. <button onClick={() => void query.refetch()}>Retry</button>
        </p>
      )}
      {query.data?.count === 0 && (
        <p className="py-3 text-sm text-muted-foreground">No matching sales records.</p>
      )}
      {query.data?.rows.map((entry) => (
        <article
          key={`${entry.source}-${entry.id}`}
          className="grid min-w-0 gap-3 rounded-md border px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
        >
          <div className="min-w-0">
            {showCustomer && (
              <Link
                to="/leads/$leadId"
                params={{ leadId: entry.lead_id }}
                className="mb-1 flex min-w-0 items-center gap-2 text-sm font-medium hover:underline"
              >
                <CustomerLogo name={entry.customer ?? "Customer"} path={entry.logo} />
                <span className="break-words">{entry.customer ?? "Archived customer"}</span>
              </Link>
            )}
            <p className="text-xs text-muted-foreground">
              {entry.sales_date} · {entry.employee ?? "Employee unavailable"}
              {entry.historical ? " · Historical record" : ""}
            </p>
            {entry.source === "sale" && (
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {entry.sales_order_number
                  ? `Sales order · ${entry.sales_order_number}`
                  : "Sales order not recorded"}
              </p>
            )}
            <div className="mt-1 grid gap-1">
              {entry.items
                .filter(
                  (item) =>
                    !filters["category"] ||
                    (item.category_id ?? `legacy:${item.category_name}`) === filters["category"],
                )
                .slice(0, 4)
                .map((item) => (
                  <p key={item.id} className="break-words text-sm">
                    <span className="font-medium">{item.product_name}</span> · {item.category_name}{" "}
                    · {formatQuantity(item.quantity, item.unit)} ·{" "}
                    <span title={securedMoney(item.value, true)}>{salesValue(item.value)}</span>
                  </p>
                ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <Badge variant={entry.status === "confirmed" ? "default" : "outline"}>
              {salesStatuses[entry.status]}
            </Badge>
            <span className="text-sm font-semibold">{salesValue(entry.total)}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(entry.id)}>
              View sale
            </Button>
          </div>
        </article>
      ))}
      {!!query.data && (query.data.count > salesPageSize || page > 0) && (
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-xs text-muted-foreground">Page {page + 1}</span>
          <Button
            variant="outline"
            size="sm"
            disabled={(page + 1) * salesPageSize >= query.data.count}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
      {selected &&
        (record ? (
          <SaleRecordDetails record={record} close={() => setSelected(undefined)} />
        ) : (
          <Dialog open onOpenChange={(open) => !open && setSelected(undefined)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Sale details</DialogTitle>
                <DialogDescription>
                  {detail.isPending ? "Loading sale…" : "This sales record is unavailable."}
                </DialogDescription>
              </DialogHeader>
            </DialogContent>
          </Dialog>
        ))}
    </div>
  );
}

function itemNotes(item: SalesItem) {
  return [
    item.description,
    ...Object.entries(item.specifications).map(([key, value]) => `${key} ${value}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

function SaleRecordDetails({ record, close }: { record: SalesRecord; close: () => void }) {
  const me = useMe();
  const people = usePeopleMap();
  const { busy, run } = useWorkflowMutation();
  const [edit, setEdit] = useState(false);
  const [decision, setDecision] = useState<"return" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const history = useQuery({
    queryKey: ["crm-sales", "record-history", record.id],
    enabled: showHistory,
    queryFn: () =>
      crmRpc<
        {
          action: string;
          actor_id: string | null;
          created_at: string;
          details: { status: keyof typeof salesStatuses | null; reason: string | null };
        }[]
      >("crm_sales_history", { _order: record.id }),
  });
  const editable =
    ["draft", "returned"].includes(record.status) &&
    !record.has_delivery_history &&
    record.can_contribute &&
    (record.recorded_by === me.id || record.can_approve);
  const orderReady = record.source !== "sale" || hasSalesOrder(record);
  const transition = (action: string) =>
    void run(
      record.source === "sale" ? "crm_transition_sale" : "crm_transition_historical_supply",
      { _id: record.id, _action: action, _reason: reason.trim() || null },
      () => {
        setDecision(null);
        setReason("");
      },
    );
  const archive = useQuery({
    queryKey: ["crm-sales", "legacy", record.id],
    enabled: showArchive && record.has_delivery_history,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_deliveries")
        .select("id,delivered_on,reference")
        .eq("order_id", record.id)
        .order("delivered_on")
        .limit(100);
      if (error) throw error;
      return (data ?? []) as { id: string; delivered_on: string; reference: string | null }[];
    },
  });
  if (edit) return <AddSale record={record} close={() => setEdit(false)} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{record.customer ?? "Sale details"}</DialogTitle>
          <DialogDescription>
            {record.sales_date} · {record.employee ?? "Employee unavailable"} ·{" "}
            {salesStatuses[record.status]}
            {record.historical ? " · Historical record" : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <p className="text-lg font-semibold">
            {salesValue(record.total)}
            {record.total && securedMoney(record.total, true) !== salesValue(record.total) && (
              <small className="block text-sm font-normal">
                {securedMoney(record.total, true)}
              </small>
            )}
          </p>
          <SalesOrderSection record={record} editable={canEditSalesOrder(record, me.id)} />
          <ul className="divide-y rounded-md border">
            {record.items.map((item) => (
              <li key={item.id} className="min-w-0 break-words p-2 text-sm">
                <p className="font-medium">{item.product_name}</p>
                <p>
                  {item.category_name} · {formatQuantity(item.quantity, item.unit)} ·{" "}
                  <span title={securedMoney(item.value, true)}>{salesValue(item.value)}</span>
                </p>
                {itemNotes(item) && <p className="text-muted-foreground">{itemNotes(item)}</p>}
              </li>
            ))}
          </ul>
          {record.remarks && (
            <p className="whitespace-pre-wrap break-words text-sm">{record.remarks}</p>
          )}
          {record.decision_reason && (
            <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
              Decision reason · {record.decision_reason}
            </p>
          )}
          {record.approved_at && (
            <p className="text-xs text-muted-foreground">
              Last approved ·{" "}
              {record.approved_by
                ? personName(people.get(record.approved_by))
                : "Employee unavailable"}{" "}
              · {dhakaTime(record.approved_at, true)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {editable && (
              <Button variant="outline" size="sm" onClick={() => setEdit(true)}>
                Edit
              </Button>
            )}
            {editable && (
              <Button size="sm" disabled={busy || !orderReady} onClick={() => transition("submit")}>
                Submit for Approval
              </Button>
            )}
            {record.can_approve &&
              (record.status === "submitted" || (editable && record.recorded_by === me.id)) && (
                <Button
                  size="sm"
                  disabled={busy || !orderReady}
                  onClick={() => transition("confirm")}
                >
                  Approve
                </Button>
              )}
            {record.can_approve &&
              !record.has_delivery_history &&
              ["submitted", "confirmed"].includes(record.status) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setDecision("return");
                    setReason("");
                  }}
                >
                  Return for Correction
                </Button>
              )}
            {record.can_approve && record.status !== "cancelled" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDecision("cancel");
                  setReason("");
                }}
              >
                Cancel Sale
              </Button>
            )}
          </div>
          {!orderReady && ["draft", "returned", "submitted"].includes(record.status) && (
            <p className="text-xs text-muted-foreground">
              A sales order number and verified document are required before submission or approval.
            </p>
          )}
          {decision && (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (reason.trim()) transition(decision);
              }}
            >
              <Textarea
                value={reason}
                aria-label="Decision reason"
                placeholder="Reason"
                maxLength={2000}
                required
                onChange={(event) => setReason(event.target.value)}
              />
              <Button disabled={busy || !reason.trim()} type="submit">
                {decision === "return" ? "Return sale" : "Confirm cancellation"}
              </Button>
            </form>
          )}
          <details onToggle={(event) => setShowHistory(event.currentTarget.open)}>
            <summary className="cursor-pointer text-sm text-muted-foreground">Sale history</summary>
            {history.isLoading && <p className="text-xs">Loading history…</p>}
            {history.isError && (
              <p role="alert" className="text-xs">
                Could not load sale history.
              </p>
            )}
            {!!history.data?.length && (
              <ul className="divide-y text-xs">
                {history.data.map((event, index) => (
                  <li key={`${event.created_at}-${index}`} className="py-1">
                    {event.details.status
                      ? salesStatuses[event.details.status]
                      : event.action.startsWith("sales.order_document_")
                        ? event.action.endsWith("added")
                          ? "Sales order attached"
                          : "Sales order replaced"
                        : event.action === "sales.order_reference_changed"
                          ? "Sales order number changed"
                          : "Record saved or updated"}{" "}
                    · {dhakaTime(event.created_at, true)}
                    {event.actor_id && ` · ${personName(people.get(event.actor_id))}`}
                    {event.details.reason && <p className="break-words">{event.details.reason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </details>
          <details onToggle={(event) => setShowArchive(event.currentTarget.open)}>
            <summary className="cursor-pointer text-sm text-muted-foreground">
              Supporting documents and archived records
            </summary>
            {showArchive && (
              <div className="mt-2 grid gap-2">
                {record.source === "sale" ? (
                  <SalesDocuments order={record.id} allowUpload={false} />
                ) : (
                  <SalesDocuments
                    record={{ kind: "historical", id: record.id }}
                    allowUpload={false}
                  />
                )}
                {archive.isError && (
                  <p role="alert" className="text-sm">
                    Could not load archived records.
                  </p>
                )}
                {archive.data?.map((entry) => (
                  <details key={entry.id}>
                    <summary className="cursor-pointer text-sm">
                      Archived delivery · {entry.delivered_on}
                      {entry.reference ? ` · ${entry.reference}` : ""}
                    </summary>
                    <SalesDocuments order={record.id} delivery={entry.id} allowUpload={false} />
                  </details>
                ))}
              </div>
            )}
          </details>
        </div>
      </DialogContent>
    </Dialog>
  );
}
