import { downloadWorkbook } from "@/lib/crm-excel";
import { SalesDocuments } from "@/components/crm/sales-documents";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { toast } from "sonner";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { compactSelect, FormField } from "@/components/crm/customer-workspace";
import { useMe } from "@/hooks/use-me";
import { personName, usePeopleMap, useTeamsMap } from "@/hooks/use-directory";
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
  crmRpc,
  crmTable,
  dhakaDate,
  dhakaTime,
  type Sale,
  type Product,
  type ProductCategory,
  type SaleItem,
  type Delivery,
  type DeliveryItem,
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
type Choice = { id: string; label: string };

function Lookup({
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

type NamedLead = { id: string; name: string; company_name: string | null; lead_number: number };
const customerLabel = (lead: NamedLead) =>
  `${lead.company_name?.trim() || lead.name} · L-${lead.lead_number}`;
const listPage = 25;
const statusLabel: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  returned: "Returned",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};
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
  const categories = useQuery({
    queryKey: ["crm-categories"],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_product_categories").select("*").order("name");
      if (error) throw error;
      return (data ?? []) as ProductCategory[];
    },
  });
  const products = useQuery({
    queryKey: ["crm-products"],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_products").select("*").order("name");
      if (error) throw error;
      return (data ?? []) as Product[];
    },
  });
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
          {["Overview", "Orders", "Deliveries", "Product catalog", "Import and export"].map(
            (value) => (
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
            ),
          )}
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
            {me.isOwner && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setProductEditor("new")}>Add product</Button>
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
          products={catalog}
          categories={categories.data ?? []}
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

function useWorkflowMutation() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async <T,>(name: string, args: Record<string, unknown>, done?: (data: T) => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await crmRpc<T>(name, args);
      await Promise.all(
        [
          "crm-sales",
          "crm-deliveries",
          "crm-report",
          "crm-company-sales",
          "crm-products",
          "crm-categories",
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      );
      done?.(data);
      toast.success("Saved");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function CategoryEditor({
  category,
  close,
}: {
  category: ProductCategory | null;
  close: () => void;
}) {
  const { busy, run } = useWorkflowMutation();
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{category ? "Edit category" : "Add category"}</DialogTitle>
          <DialogDescription>
            Define the specifications available to products in this category.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            void run(
              "crm_save_product_category",
              {
                _id: category?.id ?? null,
                _name: f.get("name"),
                _keys: String(f.get("keys"))
                  .split(",")
                  .map((k) => k.trim())
                  .filter(Boolean),
              },
              close,
            );
          }}
        >
          <FormField label="Name">
            <Input name="name" defaultValue={category?.name} required />
          </FormField>
          <FormField label="Specification names, separated by commas">
            <Input name="keys" defaultValue={category?.specification_keys.join(", ")} />
          </FormField>
          <Button type="submit" disabled={busy}>
            Save category
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function ProductEditor({
  product,
  categories,
  close,
}: {
  product: Product | null;
  categories: ProductCategory[];
  close: () => void;
}) {
  const [category, setCategory] = useState(product?.category_id ?? "");
  const { busy, run } = useWorkflowMutation();
  const keys = categories.find((c) => c.id === category)?.specification_keys ?? [];
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{product ? "Edit product" : "Add product"}</DialogTitle>
          <DialogDescription>
            Manage catalog details and supported measurement units.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const f = new FormData(event.currentTarget);
            void run(
              "crm_save_product",
              {
                _id: product?.id ?? null,
                _data: {
                  ...Object.fromEntries(f),
                  active: f.has("active"),
                  units: String(f.get("units"))
                    .split(",")
                    .map((x) => x.trim())
                    .filter(Boolean),
                  specifications: Object.fromEntries(
                    keys.map((k) => [k, f.get(`spec-${k}`)]).filter(([, v]) => !!v),
                  ),
                },
              },
              close,
            );
          }}
        >
          <FormField label="Product code">
            <Input name="code" defaultValue={product?.code} required />
          </FormField>
          <FormField label="Product name">
            <Input name="name" defaultValue={product?.name} required />
          </FormField>
          <FormField label="Category">
            <select
              className={compactSelect}
              name="category_id"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              required
            >
              <option value="">Select category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Description">
            <Textarea name="description" rows={2} defaultValue={product?.description ?? ""} />
          </FormField>
          {keys.map((k) => (
            <FormField key={k} label={k}>
              <Input name={`spec-${k}`} defaultValue={product?.specifications[k]} />
            </FormField>
          ))}
          <FormField label="Units, separated by commas">
            <Input
              name="units"
              defaultValue={product?.units.join(", ")}
              placeholder="pieces, metric tons"
              required
            />
          </FormField>
          <FormField label="Default unit">
            <Input name="default_unit" defaultValue={product?.default_unit} required />
          </FormField>
          <FormField label="Product image URL">
            <Input name="image_url" type="url" defaultValue={product?.image_url ?? ""} />
          </FormField>
          <label className="text-sm">
            <input name="active" type="checkbox" defaultChecked={product?.active ?? true} /> Active
          </label>
          <Button type="submit" disabled={busy}>
            Save product
          </Button>
        </form>
      </DialogContent>
    </Dialog>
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
function OrderEditor({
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
            return (
              <fieldset key={item.key} className="grid gap-2 rounded-lg border p-3">
                <legend className="px-1 text-sm font-semibold">Item {i + 1}</legend>
                <Lookup
                  label="Product"
                  options={products
                    .filter((p) => p.active)
                    .map((p) => ({ id: p.id, label: `${p.code} · ${p.name}` }))}
                  value={item.product_id}
                  required
                  onChange={(id) =>
                    patch(item.key, {
                      product_id: id,
                      unit: products.find((p) => p.id === id)?.default_unit ?? "",
                      specifications: {},
                    })
                  }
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
                      {product?.units.map((unit) => (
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

function SaleDetails({
  sale,
  edit,
  deliveriesOnly,
}: {
  sale: Sale;
  edit: () => void;
  deliveriesOnly: boolean;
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
  const [adding, setAdding] = useState<Delivery | "new" | null>(null);
  const [deliveryRequest, setDeliveryRequest] = useState("");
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
          {editable && (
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
            <FormField key={item.id} label={`${item.product_name} · ${item.unit}`}>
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
