import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { crmRpc } from "@/lib/customer-workflows";
import { formatQuantity } from "@/lib/quantity-format";
import { securedMoney } from "@/lib/secured-money";
import { salesValue, type SalesItem } from "@/lib/sales-records";
import { periodLabel, type SalesPeriod } from "@/lib/sales-period";
import { CustomerLogo } from "./customer-logo";

type Report = {
  total: string;
  orders: number;
  categories: { category_id: string | null; category_name: string; total: string }[];
  customer_rows: { lead_id: string; customer: string; total: string }[];
  rows: {
    id: string;
    lead_id: string;
    customer: string;
    logo: string | null;
    employee: string;
    ordered_on: string;
    total: string;
    items: SalesItem[];
  }[];
};

export function CompanySalesBreakdown({
  period,
  close,
}: {
  period: SalesPeriod;
  close: () => void;
}) {
  const [page, setPage] = useState(0);
  const report = useQuery({
    queryKey: ["crm-company-sales", "breakdown", period.start_on, period.end_before, page],
    queryFn: () =>
      crmRpc<Report>("crm_company_sales_breakdown", {
        _from: period.start_on,
        _before: period.end_before,
        _offset: page * 25,
      }),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Sales breakdown</DialogTitle>
          <DialogDescription>{periodLabel(period.start_on, true)}</DialogDescription>
        </DialogHeader>
        {report.isPending && (
          <p className="text-sm text-muted-foreground">Loading approved sales…</p>
        )}
        {report.isError && (
          <p role="alert" className="text-sm text-destructive">
            Could not load sales. <button onClick={() => void report.refetch()}>Retry</button>
          </p>
        )}
        {report.data && (
          <div className="grid gap-3">
            <p className="text-lg font-semibold">
              {securedMoney(report.data.total)}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                · {report.data.orders} approved sales
              </span>
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <details className="rounded-md border p-2 text-sm">
                <summary className="cursor-pointer font-medium">Sales by category</summary>
                {report.data.categories.map((row) => (
                  <p key={`${row.category_id}-${row.category_name}`}>
                    {row.category_name} · {securedMoney(row.total)}
                  </p>
                ))}
              </details>
              <details className="rounded-md border p-2 text-sm">
                <summary className="cursor-pointer font-medium">Sales by customer</summary>
                {report.data.customer_rows.map((row) => (
                  <p key={row.lead_id}>
                    {row.customer} · {securedMoney(row.total)}
                  </p>
                ))}
              </details>
            </div>
            {!report.data.orders && (
              <p className="text-sm text-muted-foreground">
                No approved sales with recorded values in this period.
              </p>
            )}
            {report.data.rows.map((row) => (
              <article key={row.id} className="grid gap-1 rounded-md border p-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    to="/leads/$leadId"
                    params={{ leadId: row.lead_id }}
                    className="inline-flex items-center gap-2 font-medium hover:underline"
                  >
                    <CustomerLogo name={row.customer} path={row.logo} />
                    {row.customer}
                  </Link>
                  <strong>{securedMoney(row.total)}</strong>
                </div>
                <p className="text-xs text-muted-foreground">
                  {row.ordered_on} · {row.employee}
                </p>
                {row.items.map((item) => (
                  <div key={item.id} className="break-words border-t pt-1">
                    <p>
                      {item.product_name} · {item.category_name} ·{" "}
                      {formatQuantity(item.quantity, item.unit)} · {salesValue(item.value)}
                    </p>
                    {item.description && (
                      <p className="text-muted-foreground">{item.description}</p>
                    )}
                  </div>
                ))}
              </article>
            ))}
            {(report.data.orders > 25 || page > 0) && (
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
                  disabled={(page + 1) * 25 >= report.data.orders}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
