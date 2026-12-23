import { CategoryEditor, ProductEditor } from "@/components/crm/catalog-editors";
import { useSalesCatalog } from "@/hooks/use-sales-catalog";
import { toast } from "sonner";
import { HistoricalSupplyRecords } from "@/components/crm/customer-supplies";
import { downloadWorkbook } from "@/lib/crm-excel";
import { Lookup, OrderEditor, SaleDetails } from "@/components/crm/sales-editors";
import { statusLabel } from "@/hooks/use-sales-workflow";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { compactSelect, FormField } from "@/components/crm/customer-workspace";
import { useMe } from "@/hooks/use-me";
import { personName, usePeopleMap, useTeamsMap } from "@/hooks/use-directory";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  crmRpc,
  crmTable,
  type Sale,
  type Product,
  type ProductCategory,
  type SalesReport,
} from "@/lib/customer-workflows";
import { securedMoney } from "@/lib/secured-money";
import { SalesExchange } from "@/components/crm/sales-exchange";

export const Route = createFileRoute("/_authenticated/_app/sales")({
  validateSearch: z.object({
    customer: z.string().uuid().optional(),
    order: z.string().uuid().optional(),
    create: z.boolean().optional(),
  }),
  head: () => ({ meta: [{ title: "Sales · SIMEX CRM" }] }),
  component: SalesWorkspace,
});
type NamedLead = { id: string; name: string; company_name: string | null; lead_number: number };
const customerLabel = (lead: NamedLead) =>
  `${lead.company_name?.trim() || lead.name} · L-${lead.lead_number}`;
const listPage = 25;
function SalesWorkspace() {
  const search = Route.useSearch();
  const people = usePeopleMap();
  const teams = useTeamsMap();
  const me = useMe();
  const [tab, setTab] = useState(search.order || search.create ? "Orders" : "Overview");
  const [active, setActive] = useState(search.order ?? "");
  const [editing, setEditing] = useState<Sale | "new" | null>(search.create ? "new" : null);
  const [productEditor, setProductEditor] = useState<Product | "new" | null>(null);
  const [categoryEditor, setCategoryEditor] = useState<ProductCategory | "new" | null>(null);
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState("");
  const [orderNo, setOrderNo] = useState("");
  const [ascending, setAscending] = useState(false);
  const [filter, setFilter] = useState<Record<string, string>>({ lead: search.customer ?? "" });
  const { products, categories } = useSalesCatalog();
  const leads = useQuery({
    queryKey: ["crm-sales-customer-directory"],
    queryFn: async () => {
      const rows: NamedLead[] = [];
      for (let start = 0; ; start += 400) {
        const { data, error } = await crmTable("leads")
          .select("id,name,company_name,lead_number")
          .is("deleted_at", null)
          .order("id")
          .range(start, start + 399);
        if (error) throw error;
        rows.push(...((data ?? []) as NamedLead[]));
        if ((data ?? []).length < 400) return rows;
      }
    },
  });
  const customers = (leads.data ?? []).map((l) => ({ id: l.id, label: customerLabel(l) }));
  const orders = useQuery({
    queryKey: ["crm-sales", tab, search.customer, status, orderNo, page, ascending],
    queryFn: async () => {
      let q = crmTable("crm_sales_orders")
        .select("*", { count: "exact" })
        .order("ordered_on", { ascending })
        .order("sales_number", { ascending });
      if (search.customer) q = q.eq("lead_id", search.customer);
      if (tab === "Deliveries") q = q.eq("status", "confirmed");
      else if (status) q = q.eq("status", status);
      if (orderNo.trim()) q = q.eq("sales_number", Number(orderNo));
      const { data, error, count } = await q.range(page * listPage, (page + 1) * listPage - 1);
      if (error) throw error;
      return { count: count ?? 0, rows: (data ?? []) as Sale[] };
    },
    enabled: tab === "Orders" || tab === "Deliveries",
  });
  const detail = useQuery({
    queryKey: ["crm-sales", "detail", active],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_sales_orders")
        .select("*")
        .eq("id", active)
        .maybeSingle();
      if (error) throw error;
      return data as Sale | null;
    },
    enabled: !!active,
  });
  const report = useQuery({
    queryKey: ["crm-report", filter],
    queryFn: () => crmRpc<SalesReport>("crm_sales_report", { _filter: filter }),
    enabled: tab === "Overview",
  });
  const catalog = products.data ?? [];
  const catalogChoices = catalog
    .filter((p) => p.active)
    .map((p) => ({ id: p.id, label: `${p.code} · ${p.name}` }));
  const selectFilter = (key: string, value: string) =>
    setFilter((previous) => ({ ...previous, [key]: value }));
  return (
    <div>
      <PageHeader title="Sales" />
      <PageBody className="space-y-4">
        <nav aria-label="Sales workspace" className="flex flex-wrap gap-2">
          {[
            "Overview",
            "Orders",
            "Deliveries",
            "Historical supplies",
            "Product catalog",
            "Import and export",
          ].map((value) => (
            <Button
              key={value}
              size="sm"
              variant={tab === value ? "default" : "outline"}
              aria-pressed={tab === value}
              onClick={() => {
                setTab(value);
                setPage(0);
                setActive("");
              }}
            >
              {value}
            </Button>
          ))}
        </nav>
        {tab === "Overview" && (
          <section className="space-y-4">
            <div className="grid gap-2 rounded-lg border bg-card p-3 sm:grid-cols-2 xl:grid-cols-4">
              <FormField label="From">
                <Input
                  type="date"
                  value={filter["from"] ?? ""}
                  onChange={(e) => selectFilter("from", e.target.value)}
                />
              </FormField>
              <FormField label="To">
                <Input
                  type="date"
                  value={filter["to"] ?? ""}
                  onChange={(e) => selectFilter("to", e.target.value)}
                />
              </FormField>
              <Lookup
                label="Customer"
                options={customers}
                value={search.customer ?? ""}
                onChange={(v) => selectFilter("lead", v)}
              />
              <Lookup
                label="Project"
                options={customers}
                onChange={(v) => selectFilter("project", v)}
              />
              <Lookup
                label="Product"
                options={catalogChoices}
                onChange={(v) => selectFilter("product", v)}
              />
              <FormField label="Product category">
                <select
                  className={compactSelect}
                  onChange={(e) => selectFilter("category", e.target.value)}
                >
                  <option value="">All categories</option>
                  {categories.data?.map((c) => (
                    <option key={c.id}>{c.name}</option>
                  ))}
                </select>
              </FormField>
              <Lookup
                label="Employee"
                options={[...people.values()].map((p) => ({
                  id: p.id,
                  label: personName(p) + " · " + (p.email ?? p.id),
                }))}
                onChange={(v) => selectFilter("employee", v)}
              />
              <Lookup
                label="Team"
                options={[...teams.values()].map((t) => ({ id: t.id, label: t.name }))}
                onChange={(v) => selectFilter("team", v)}
              />
              <FormField label="Delivery status">
                <select
                  className={compactSelect}
                  onChange={(e) => selectFilter("delivery_status", e.target.value)}
                >
                  <option value="">All statuses</option>
                  <option value="pending">Pending</option>
                  <option value="partial">Partially delivered</option>
                  <option value="delivered">Fully delivered</option>
                </select>
              </FormField>
            </div>
            {report.isError && <p role="alert">{report.error.message}</p>}
            {report.isLoading && <p>Loading sales…</p>}
            {report.data && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const values = report.data;
                    if (!values) return;
                    void downloadWorkbook("filtered-sales-report", [
                      [
                        "Section",
                        "Record",
                        "Unit",
                        "Ordered",
                        "Supplied",
                        "Remaining",
                        "Total BDT",
                      ],
                      [
                        "Summary",
                        `${values.orders} confirmed orders`,
                        "",
                        "",
                        "",
                        "",
                        Number(values.total),
                      ],
                      ...values.months.map((m) => [
                        "Month",
                        m.month,
                        "",
                        "",
                        "",
                        "",
                        Number(m.total),
                      ]),
                      ...values.customers.map((c) => [
                        "Customer",
                        customers.find((customer) => customer.id === c.lead_id)?.label ?? c.lead_id,
                        "",
                        "",
                        "",
                        "",
                        Number(c.total),
                      ]),
                      ...values.employees.map((e) => [
                        "Employee",
                        personName(people.get(e.employee_id)),
                        "",
                        "",
                        "",
                        "",
                        Number(e.total),
                      ]),
                      ...values.products.map((product) => [
                        "Product",
                        product.product_name,
                        product.unit,
                        Number(product.ordered),
                        Number(product.supplied),
                        Number(product.remaining),
                        Number(product.sales),
                      ]),
                    ]).catch((error) => toast.error((error as Error).message));
                  }}
                >
                  Export this report
                </Button>
                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    ["Confirmed sales", securedMoney(report.data.total)],
                    ["This month", securedMoney(report.data.month_total)],
                    ["Confirmed orders", report.data.orders],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-lg border bg-card p-3">
                      <p className="text-sm text-muted-foreground">{label}</p>
                      <p className="text-xl font-semibold">{value}</p>
                    </div>
                  ))}
                </div>
                <div className="grid gap-3 lg:grid-cols-2">
                  <ReportGroup
                    title="Monthly sales"
                    rows={report.data.months.map((x) => [
                      x.month.slice(0, 7),
                      securedMoney(x.total),
                    ])}
                  />
                  <ReportGroup
                    title="Sales by customer"
                    rows={report.data.customers.map((x) => [
                      customers.find((c) => c.id === x.lead_id)?.label ?? "Customer",
                      securedMoney(x.total),
                    ])}
                  />
                  <ReportGroup
                    title="Sales by employee"
                    rows={report.data.employees.map((x) => [
                      personName(people.get(x.employee_id)),
                      securedMoney(x.total),
                    ])}
                  />
                  <ReportGroup
                    title="Sales and supply by product"
                    rows={report.data.products.map((x) => [
                      `${x.product_name} · ${x.unit}`,
                      `${securedMoney(x.sales)} · ${x.supplied} supplied · ${x.remaining} remaining`,
                    ])}
                  />
                </div>
              </>
            )}
          </section>
        )}
        {(tab === "Orders" || tab === "Deliveries") && (
          <section className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {tab === "Orders" && <Button onClick={() => setEditing("new")}>Add sale</Button>}
              <Input
                className="w-36"
                type="search"
                inputMode="numeric"
                aria-label="Sales ID"
                placeholder="Sales ID"
                value={orderNo}
                onChange={(e) => {
                  setOrderNo(e.target.value.replace(/[^0-9]/g, ""));
                  setPage(0);
                }}
              />
              {tab === "Orders" && (
                <select
                  className={compactSelect + " max-w-40"}
                  aria-label="Order status"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">All statuses</option>
                  {Object.entries(statusLabel).map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setAscending(!ascending);
                  setPage(0);
                }}
              >
                {ascending ? "Oldest first" : "Newest first"}
              </Button>
            </div>
            {orders.isError && <p role="alert">{orders.error.message}</p>}
            {orders.isLoading && <p>Loading orders…</p>}
            {orders.data && !orders.data.rows.length && (
              <p className="text-sm text-muted-foreground">No matching sales orders.</p>
            )}
            {orders.data?.rows.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setActive(s.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border bg-card p-3 text-left text-sm hover:bg-accent"
              >
                <span>
                  <strong>Sale {s.sales_number}</strong> ·{" "}
                  {customers.find((c) => c.id === s.lead_id)?.label ?? "Customer"}
                </span>
                <span>
                  {s.ordered_on} · {statusLabel[s.status]} · {securedMoney(String(s.total))}
                </span>
              </button>
            ))}
            {orders.data && orders.data.count > listPage && (
              <div className="flex gap-2">
                <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button
                  variant="outline"
                  disabled={(page + 1) * listPage >= orders.data.count}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </Button>
              </div>
            )}
          </section>
        )}
        {tab === "Product catalog" && (
          <section className="space-y-3">
            {(me.isOwner || me.isManager) && (
              <div className="flex flex-wrap gap-2">
                {me.isOwner && <Button onClick={() => setProductEditor("new")}>Add product</Button>}
                <Button variant="outline" onClick={() => setCategoryEditor("new")}>
                  Add category
                </Button>
                {categories.data?.map((category) => (
                  <Button
                    key={category.id}
                    size="sm"
                    variant="ghost"
                    onClick={() => setCategoryEditor(category)}
                  >
                    {category.name}
                    {category.active === false ? " (Archived)" : ""}
                  </Button>
                ))}
              </div>
            )}
            <CatalogList
              products={catalog}
              categories={categories.data ?? []}
              canEdit={me.isOwner}
              edit={setProductEditor}
            />
          </section>
        )}
        {tab === "Historical supplies" && (
          <HistoricalSupplyRecords
            {...(search.customer ? { leadId: search.customer } : {})}
            customers={customers}
          />
        )}
        {tab === "Import and export" && (
          <SalesExchange
            leads={leads.data ?? []}
            products={catalog}
            categories={categories.data ?? []}
          />
        )}
      </PageBody>
      {!!active && !editing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setActive("");
          }}
        >
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {detail.data ? `Sale ${detail.data.sales_number}` : "Sales order"}
              </DialogTitle>
              <DialogDescription>
                {detail.data
                  ? (customers.find((c) => c.id === detail.data?.lead_id)?.label ??
                    "Customer order")
                  : "Loading order details"}
              </DialogDescription>
            </DialogHeader>
            {detail.data ? (
              <SaleDetails
                sale={detail.data}
                edit={() => setEditing(detail.data!)}
                deliveriesOnly={tab === "Deliveries"}
              />
            ) : detail.isFetched ? (
              <p>Order unavailable.</p>
            ) : (
              <p>Loading…</p>
            )}
          </DialogContent>
        </Dialog>
      )}
      {editing && (
        <OrderEditor
          sale={editing === "new" ? null : editing}
          customer={search.customer ?? ""}
          customers={customers}
          employees={[...people.values()]
            .filter(
              (p) =>
                p.status === "active" &&
                (me.isOwner ||
                  me.managedTeamIds.includes(p.primary_team_id ?? "") ||
                  p.id === me.id),
            )
            .map((p) => ({ id: p.id, label: personName(p) + " · " + (p.email ?? p.id) }))}
          close={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            setActive(id);
          }}
        />
      )}
      {productEditor && (
        <ProductEditor
          product={productEditor === "new" ? null : productEditor}
          categories={categories.data ?? []}
          close={() => setProductEditor(null)}
        />
      )}
      {categoryEditor && (
        <CategoryEditor
          category={categoryEditor === "new" ? null : categoryEditor}
          close={() => setCategoryEditor(null)}
        />
      )}
    </div>
  );
}

function ReportGroup({ title, rows }: { title: string; rows: Array<[string, string]> }) {
  return (
    <section className="rounded-lg border bg-card p-3">
      <h2 className="font-semibold">{title}</h2>
      {rows.length ? (
        <ul className="divide-y">
          {rows.map(([name, value], i) => (
            <li key={i} className="flex flex-wrap justify-between gap-1 py-1.5 text-sm">
              <span>{name}</span>
              <span>{value}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No matching sales.</p>
      )}
    </section>
  );
}

function CatalogList({
  products,
  categories,
  canEdit,
  edit,
}: {
  products: Product[];
  categories: ProductCategory[];
  canEdit: boolean;
  edit: (p: Product) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const visible = products.filter((p) =>
    `${p.name} ${p.code}`.toLowerCase().includes(search.toLowerCase()),
  );
  return (
    <div className="space-y-2">
      <Input
        placeholder="Search products"
        aria-label="Search products"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setPage(0);
        }}
      />
      {!visible.length && <p className="text-sm text-muted-foreground">No matching products.</p>}
      {visible.slice(page * listPage, (page + 1) * listPage).map((product) => (
        <article
          key={product.id}
          className="flex flex-wrap justify-between gap-2 rounded-lg border bg-card p-3 text-sm"
        >
          <div className="min-w-0">
            {product.image_url && (
              <img
                className="mb-2 size-14 rounded-md border object-cover"
                src={product.image_url}
                alt={product.name}
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            )}
            <strong>
              {product.code} · {product.name}
            </strong>
            <p>
              {categories.find((c) => c.id === product.category_id)?.name} ·{" "}
              {product.units.join(", ")}
              {product.active ? "" : " · Archived"}
            </p>
            {product.description && <p className="text-muted-foreground">{product.description}</p>}
          </div>
          {Object.keys(product.specifications).length > 0 && (
            <p className="basis-full text-xs text-muted-foreground">
              {Object.entries(product.specifications)
                .map(([key, value]) => `${key} ${value}`)
                .join(" · ")}
            </p>
          )}
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => edit(product)}>
              Edit
            </Button>
          )}
        </article>
      ))}
      {visible.length > listPage && (
        <div className="flex gap-2">
          <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button
            variant="outline"
            disabled={(page + 1) * listPage >= visible.length}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
