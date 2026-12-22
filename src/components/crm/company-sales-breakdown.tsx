import { useDeferredValue, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { crmRpc, type SaleItem } from "@/lib/customer-workflows";
import { downloadWorkbook } from "@/lib/crm-excel";
import { securedMoney } from "@/lib/secured-money";
import { periodLabel, type SalesPeriod } from "@/lib/sales-period";
import { CustomerLogo } from "./customer-logo";

type Order = {
  id: string;
  lead_id: string;
  sales_number: number;
  reference: string | null;
  ordered_on: string;
  customer: string;
  employee: string;
  logo: string | null;
  delivery_status: string;
  total: string;
  items: SaleItem[];
};
type Report = {
  total: string;
  orders: number;
  customers: number;
  rows: Order[];
  categories: { category_id: string | null; category_name: string; total: string }[];
  customer_rows: { lead_id: string; customer: string; total: string }[];
};
const pageSize = 25;
const specs = (item: SaleItem) =>
  Object.entries(item.specifications)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
export function CompanySalesBreakdown({
  period,
  close,
}: {
  period: SalesPeriod;
  close: () => void;
}) {
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search);
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState(false);
  const params = { _from: period.start_on, _before: period.end_before };
  const queryPage = (offset: number) =>
    crmRpc<Report>("crm_company_sales_breakdown", {
      ...params,
      _search: deferred,
      _category: category || null,
      _sort: sort,
      _offset: offset,
    });
  const report = useQuery({
    queryKey: ["crm-company-sales", "breakdown", params, deferred, category, sort, page],
    queryFn: () => queryPage(page * pageSize),
  });
  const categoryOptions = useQuery({
    queryKey: ["crm-company-sales", "breakdown", params, "", "", "recent", 0],
    queryFn: () => crmRpc<Report>("crm_company_sales_breakdown", params),
  });
  async function exportOrders() {
    setExporting(true);
    try {
      const rows: Order[] = [];
      const seen = new Set<string>();
      for (let offset = 0; ; offset += pageSize) {
        const result = await queryPage(offset);
        for (const order of result.rows)
          if (!seen.has(order.id)) {
            seen.add(order.id);
            rows.push(order);
          }
        if (result.rows.length < pageSize || offset + pageSize >= result.orders) break;
      }
      await downloadWorkbook("company-sales", [
        [
          "Order",
          "Reference",
          "Date",
          "Customer",
          "Category",
          "Product",
          "Specifications",
          "Quantity",
          "Unit",
          "Unit price",
          "Discount",
          "Line value",
          "Order value",
          "Employee",
          "Delivery",
        ],
        ...rows.flatMap((order) =>
          order.items.map((item, index) => [
            `S-${order.sales_number}`,
            order.reference ?? "",
            order.ordered_on,
            order.customer,
            item.category_name,
            item.product_name,
            specs(item),
            Number(item.quantity),
            item.unit,
            Number(item.unit_price),
            Number(item.discount),
            Number(item.line_total),
            index === 0 ? Number(order.total) : null,
            order.employee,
            order.delivery_status,
          ]),
        ),
      ]);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setExporting(false);
    }
  }
  const data = report.data;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Sales breakdown</DialogTitle>
          <DialogDescription>{periodLabel(period.start_on, true)}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          <Input
            aria-label="Search sales"
            placeholder="Search orders, customers or products"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
          <select
            aria-label="Sales category"
            className="rounded-md border bg-background px-2 py-2 text-sm"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All categories</option>
            {[
              ...new Map(
                categoryOptions.data?.categories
                  .filter((c) => c.category_id)
                  .map((c) => [c.category_id!, c.category_name]),
              ).entries(),
            ].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort orders"
            className="rounded-md border bg-background px-2 py-2 text-sm"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(0);
            }}
          >
            <option value="recent">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="value">Highest value</option>
          </select>
          <Button
            size="sm"
            disabled={exporting || !data?.orders}
            onClick={() => void exportOrders()}
          >
            Export Excel
          </Button>
        </div>
        {report.isError && <p role="alert">{report.error.message}</p>}
        {!data && !report.isError && <p>Loading sales…</p>}
        {data && (
          <>
            <p className="rounded-md border p-2 text-sm">
              <strong>{securedMoney(data.total)}</strong> · {data.orders} confirmed orders ·{" "}
              {data.customers} purchasing customers
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <details className="rounded-md border p-2 text-sm">
                <summary>Product categories</summary>
                {data.categories.map((c) => (
                  <p key={`${c.category_id}-${c.category_name}`}>
                    {c.category_name} · {securedMoney(c.total)}
                  </p>
                ))}
              </details>
              <details className="rounded-md border p-2 text-sm">
                <summary>Customer sales</summary>
                {data.customer_rows.map((c) => (
                  <p key={c.lead_id}>
                    <Link
                      className="text-primary"
                      to="/leads/$leadId"
                      params={{ leadId: c.lead_id }}
                    >
                      {c.customer}
                    </Link>{" "}
                    · {securedMoney(c.total)}
                  </p>
                ))}
              </details>
            </div>
            {!data.rows.length && (
              <p className="text-sm text-muted-foreground">No confirmed sales in this selection.</p>
            )}
            <div className="divide-y rounded-md border">
              {data.rows.map((order) => (
                <details key={order.id} className="p-2 text-sm">
                  <summary className="cursor-pointer">
                    <span className="inline-flex max-w-full flex-wrap items-center gap-2 align-middle">
                      <CustomerLogo name={order.customer} path={order.logo} />
                      <strong>
                        S-{order.sales_number} · {order.customer}
                      </strong>{" "}
                      {securedMoney(order.total)}
                    </span>
                    <span className="ml-3 block text-xs text-muted-foreground">
                      {order.ordered_on} · {order.employee} · {order.delivery_status}
                      {order.reference ? ` · ${order.reference}` : ""}
                    </span>
                  </summary>
                  <ul className="space-y-2 py-2">
                    {order.items.map((item) => (
                      <li key={item.id} className="rounded bg-muted/40 p-2">
                        <strong>
                          {item.category_name} · {item.product_name}
                        </strong>
                        <p>{specs(item)}</p>
                        <p>
                          {item.quantity} {item.unit} × {securedMoney(String(item.unit_price))}
                          {Number(item.discount)
                            ? ` · Discount ${securedMoney(String(item.discount))}`
                            : ""}{" "}
                          · {securedMoney(String(item.line_total))}
                        </p>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-3">
                    <Link
                      className="text-primary"
                      to="/sales"
                      search={{ order: order.id, customer: order.lead_id }}
                    >
                      Open order
                    </Link>
                    <Link
                      className="text-primary"
                      to="/leads/$leadId"
                      params={{ leadId: order.lead_id }}
                    >
                      Open customer
                    </Link>
                  </div>
                </details>
              ))}
            </div>
            {data.orders > pageSize && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!page}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(page + 1) * pageSize >= data.orders}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
