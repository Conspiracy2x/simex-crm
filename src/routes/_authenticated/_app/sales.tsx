import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useDeferredValue, useRef, useState } from "react";
import { toast } from "sonner";
import { serializeSafeCsv } from "@/lib/csv";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { ManageSalesCategories } from "@/components/crm/catalog-editors";
import { compactSelect, FormField } from "@/components/crm/customer-workspace";
import { SalesRecords } from "@/components/crm/customer-supplies";
import { AddSale } from "@/components/crm/sales-editors";
import { usePeople } from "@/hooks/use-directory";
import { useMe } from "@/hooks/use-me";
import { useSalesCategories } from "@/hooks/use-sales-catalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { crmRpc } from "@/lib/customer-workflows";
import {
  salesCustomersOptions,
  salesStatuses,
  salesPageSize,
  type SalesRecord,
} from "@/lib/sales-records";
import { securedMoney } from "@/lib/secured-money";

export const Route = createFileRoute("/_authenticated/_app/sales")({
  validateSearch: z.object({
    customer: z.string().uuid().optional(),
    order: z.string().uuid().optional(),
    create: z.boolean().optional(),
  }),
  head: () => ({ meta: [{ title: "Sales · SIMEX CRM" }] }),
  component: Sales,
});

function Sales() {
  const route = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const me = useMe();
  const approver = me.isOwner || me.isManager;
  const [add, setAdd] = useState(route.create ?? false);
  const [manage, setManage] = useState(false);
  const [filters, setFilters] = useState<Record<string, string | boolean>>(
    route.customer ? { customer: route.customer } : {},
  );
  const deferred = useDeferredValue(filters);
  const [exporting, setExporting] = useState(false);
  const exportLock = useRef(false);
  async function exportSales() {
    if (exportLock.current) return;
    exportLock.current = true;
    setExporting(true);
    try {
      const applied = deferred["review"] ? { ...deferred, status: "submitted" } : deferred;
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += salesPageSize) {
        const result = await crmRpc<{ rows: SalesRecord[]; count: number }>("crm_sales_feed", {
          _filters: applied,
          _offset: offset,
        });
        for (const sale of result.rows)
          for (const item of sale.items)
            rows.push({
              "Record ID": sale.id,
              "Sales order number": sale.sales_order_number ?? "",
              Customer: sale.customer ?? "",
              "Sales date": sale.sales_date,
              Employee: sale.employee ?? "",
              Status: salesStatuses[sale.status],
              Product: item.product_name,
              Category: item.category_name,
              Quantity: item.quantity,
              Unit: item.unit,
              "Item value BDT": item.value ?? "",
              Historical: sale.historical ? "Yes" : "No",
            });
        if (result.rows.length < salesPageSize || offset + salesPageSize >= result.count) break;
      }
      if (!rows.length) {
        toast.info("No matching sales to export.");
        return;
      }
      const url = URL.createObjectURL(
        new Blob([serializeSafeCsv(rows)], { type: "text/csv;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "simex-sales.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      toast.error("Could not export sales.");
    } finally {
      exportLock.current = false;
      setExporting(false);
    }
  }
  const update = (name: string, value: string | boolean) =>
    setFilters((previous) => ({ ...previous, [name]: value }));
  const customers = useQuery(salesCustomersOptions);
  const categories = useSalesCategories();
  const people = usePeople();
  const periods = useQuery({
    queryKey: ["crm-sales", "periods"],
    queryFn: () => crmRpc<{ total: string; current: string; previous: string }>("crm_sale_periods"),
    refetchInterval: 60_000,
  });
  const contextCustomer =
    add && route.customer
      ? customers.data?.find((entry) => entry.id === route.customer)
      : undefined;
  return (
    <>
      <PageHeader title="Sales" description="Approved sales and customer purchase history" />
      <PageBody className="space-y-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              ["total", "Total Sales"],
              ["current", "Current Month Sales"],
              ["previous", "Previous Month Sales"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="rounded-md border bg-card px-3 py-2">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="break-all text-lg font-semibold tabular-nums">
                {securedMoney(periods.data?.[key])}
              </p>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Approved sales across customers you can access
          </p>
          {periods.isError && (
            <p role="alert" className="text-xs text-destructive">
              Sales totals are unavailable.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {approver && (
              <Button
                type="button"
                size="sm"
                variant={filters["review"] ? "secondary" : "outline"}
                aria-pressed={!!filters["review"]}
                onClick={() => update("review", !filters["review"])}
              >
                Pending Approval
              </Button>
            )}
            {approver && (
              <Button type="button" size="sm" variant="outline" onClick={() => setManage(true)}>
                Manage Categories
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={exporting}
              onClick={() => void exportSales()}
            >
              {exporting ? "Exporting…" : "Export CSV"}
            </Button>
            <Button type="button" size="sm" onClick={() => setAdd(true)}>
              Add Sale
            </Button>
          </div>
        </div>
        <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Search sales">
            <Input
              value={String(filters["search"] ?? "")}
              onChange={(e) => update("search", e.target.value)}
              placeholder="Customer, product or sales order number"
            />
          </FormField>
          <FormField label="Customer">
            <select
              className={compactSelect}
              value={String(filters["customer"] ?? "")}
              onChange={(e) => update("customer", e.target.value)}
            >
              <option value="">All customers</option>
              {customers.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Product category">
            <select
              className={compactSelect}
              value={String(filters["category"] ?? "")}
              onChange={(e) => update("category", e.target.value)}
            >
              <option value="">All categories</option>
              {categories.data?.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="From">
            <Input
              type="date"
              value={String(filters["from"] ?? "")}
              onChange={(e) => update("from", e.target.value)}
            />
          </FormField>
          <FormField label="To">
            <Input
              type="date"
              value={String(filters["to"] ?? "")}
              onChange={(e) => update("to", e.target.value)}
            />
          </FormField>
          <FormField label="Approval status">
            <select
              className={compactSelect}
              disabled={!!filters["review"]}
              value={String(filters["review"] ? "submitted" : (filters["status"] ?? ""))}
              onChange={(e) => update("status", e.target.value)}
            >
              <option value="">All statuses</option>
              {Object.entries(salesStatuses).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          {approver && (
            <FormField label="Recorded by">
              <select
                className={compactSelect}
                value={String(filters["employee"] ?? "")}
                onChange={(e) => update("employee", e.target.value)}
              >
                <option value="">All employees</option>
                {people.data?.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.full_name || person.email}
                  </option>
                ))}
              </select>
            </FormField>
          )}
        </div>
        <SalesRecords
          key={JSON.stringify(deferred)}
          filters={deferred["review"] ? { ...deferred, status: "submitted" } : deferred}
          {...(route.order ? { initialRecord: route.order } : {})}
        />
      </PageBody>
      {add && (!route.customer || !customers.isPending) && (
        <AddSale
          {...(contextCustomer ? { customer: contextCustomer } : {})}
          close={() => {
            setAdd(false);
            if (route.create)
              void navigate({
                search: {
                  ...(route.customer ? { customer: route.customer } : {}),
                  ...(route.order ? { order: route.order } : {}),
                },
                replace: true,
              });
          }}
        />
      )}
      {manage && <ManageSalesCategories close={() => setManage(false)} />}
    </>
  );
}
