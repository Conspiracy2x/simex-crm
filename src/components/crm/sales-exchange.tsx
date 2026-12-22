import type { HistoricalSupply } from "./customer-supplies";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useMe } from "@/hooks/use-me";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  crmRpc,
  dhakaDate,
  crmTable,
  type Product,
  type ProductCategory,
  type Sale,
  type SaleItem,
  type SalesReport,
} from "@/lib/customer-workflows";
import { downloadWorkbook, readWorkbook } from "@/lib/crm-excel";

const columns = {
  products: ["code", "name", "category", "units", "default_unit", "description", "specifications"],
  sales: [
    "import_key",
    "customer_number",
    "order_date",
    "project_number",
    "reference",
    "product_code",
    "unit",
    "quantity",
    "unit_price",
    "discount",
    "remarks",
  ],
  "historical supplies": [
    "import_key",
    "customer_number",
    "supply_date",
    "project_number",
    "reference",
    "product_code",
    "unit",
    "quantity",
    "specifications",
    "remarks",
  ],
  deliveries: [
    "import_key",
    "sales_number",
    "delivery_date",
    "reference",
    "order_item_id",
    "quantity",
    "remarks",
  ],
} as const;
type Kind = keyof typeof columns;
type Inputs = Record<string, string>;
type Preview = { id: number; data: Inputs; selected: boolean };
type Customer = { id: string; name: string; company_name: string | null; lead_number: number };
const number = (s: string | undefined) =>
  !!s && /^\d+(\.\d+)?$/.test(s) && Number.isFinite(Number(s));
function validDate(s: string | undefined) {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s);
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === s;
}
const excelDate = (value: string) => new Date(`${value}T00:00:00Z`);

export function SalesExchange({
  leads,
  products,
  categories,
}: {
  leads: Customer[];
  products: Product[];
  categories: ProductCategory[];
}) {
  const me = useMe();
  const qc = useQueryClient();
  const history = useQuery({
    queryKey: ["crm-import-history", me.id],
    queryFn: () =>
      crmRpc<{ action: string; created_at: string; rows: number; confirmed: boolean }[]>(
        "crm_import_history",
      ),
  });
  const [kind, setKind] = useState<Kind>("products");
  const [rows, setRows] = useState<Preview[]>([]);
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [deliveryOrders, setDeliveryOrders] = useState<Sale[]>([]);
  const [deliveryItems, setDeliveryItems] = useState<SaleItem[]>([]);
  const [knownKeys, setKnownKeys] = useState<Set<string>>(new Set());
  const schema = columns[kind];
  async function getRows<T>(
    relation: string,
    select = "*",
    constraints?: { column: string; values: string[] },
  ) {
    const result: T[] = [];
    for (let start = 0; start < 50000; start += 500) {
      let q = crmTable(relation)
        .select(select)
        .range(start, start + 499);
      if (constraints) q = q.in(constraints.column, constraints.values);
      const { data, error } = await q;
      if (error) throw error;
      result.push(...((data ?? []) as T[]));
      if ((data ?? []).length < 500) return result;
    }
    throw new Error("Export exceeds 50,000 rows");
  }
  const groupKey = (row: Inputs) =>
    kind === "deliveries"
      ? `${row["sales_number"]}/${row["import_key"]}`
      : (row["import_key"] ?? "");
  function resolve(row: Inputs) {
    const lead = leads.find((l) => String(l.lead_number) === row["customer_number"]);
    const project = leads.find((l) => String(l.lead_number) === row["project_number"]);
    const product = products.find(
      (p) => p.code.toUpperCase() === row["product_code"]?.toUpperCase(),
    );
    const order = deliveryOrders.find((s) => String(s.sales_number) === row["sales_number"]);
    const item = deliveryItems.find(
      (i) => i.id === row["order_item_id"] && i.order_id === order?.id,
    );
    const categoryMatches = categories.filter(
      (c) => c.name.toLowerCase() === row["category"]?.toLowerCase(),
    );
    const category = categoryMatches.length === 1 ? categoryMatches[0] : undefined;
    return { lead, project, product, order, item, category };
  }
  const errorFor = (row: Inputs, id: number) => {
    const m = resolve(row);
    if (kind === "products") {
      if (!row["name"] || !row["code"] || !m.category || m.category.active === false)
        return "Enter a name, unique code and an existing category";
      if (
        products.some((p) => p.code.toUpperCase() === row["code"]!.toUpperCase()) ||
        rows.some((r) => r.id < id && r.data["code"]?.toUpperCase() === row["code"]!.toUpperCase())
      )
        return "Duplicate product code";
      const units = (row["units"] ?? "").split(",").map((x) => x.trim());
      if (m.category.units?.length && units.some((unit) => !m.category!.units.includes(unit)))
        return "Use units supported by the category";
      if (!row["default_unit"] || !units.includes(row["default_unit"]))
        return "Default unit must be among supported units";
      try {
        const spec = JSON.parse(row["specifications"] || "{}");
        if (
          !spec ||
          typeof spec !== "object" ||
          Array.isArray(spec) ||
          Object.keys(spec).some((k) => !m.category!.specification_keys.includes(k))
        )
          return "Invalid category specifications";
      } catch {
        return "Specifications must be a JSON object";
      }
      return "";
    }
    if (!row["import_key"]) return "Enter a stable import key";
    if (knownKeys.has(groupKey(row))) return "This import has already been recorded";
    if (!number(row["quantity"]) || Number(row["quantity"]) <= 0)
      return "Enter a positive quantity";
    if (kind === "sales") {
      if (!m.lead || !m.product?.active || !m.product.units.includes(row["unit"] ?? ""))
        return "Customer, active product or unit could not be matched";
      if (row["project_number"] && !m.project) return "Project could not be matched";
      if (
        !validDate(row["order_date"]) ||
        !number(row["unit_price"]) ||
        (row["discount"] && !number(row["discount"]))
      )
        return "Invalid date, price or discount";
    } else if (kind === "historical supplies") {
      const category = categories.find((entry) => entry.id === m.product?.category_id);
      if (
        !m.lead ||
        !m.product?.active ||
        !category ||
        category.active === false ||
        !m.product.units.includes(row["unit"] ?? "") ||
        (category.units?.length && !category.units.includes(row["unit"] ?? ""))
      )
        return "Match a customer, active product and supported unit";
      if (
        !validDate(row["supply_date"]) ||
        row["supply_date"]! > dhakaDate() ||
        Number(row["quantity"]) >= 1e12 ||
        (row["quantity"]?.split(".")[1]?.length ?? 0) > 6
      )
        return "Enter a past supply date and a valid quantity";
      if (row["project_number"] && !m.project) return "Project could not be matched";
      try {
        const spec = JSON.parse(row["specifications"] || "{}");
        if (
          !spec ||
          typeof spec !== "object" ||
          Array.isArray(spec) ||
          Object.keys(spec).some((key) => !category.specification_keys.includes(key))
        )
          return "Invalid category specifications";
      } catch {
        return "Specifications must be a JSON object";
      }
    } else {
      if (!m.order || !m.item || !validDate(row["delivery_date"]))
        return "Match a confirmed order, its item and a valid date";
      if (
        rows.some(
          (r) =>
            r.id < id &&
            r.data["import_key"] === row["import_key"] &&
            r.data["sales_number"] === row["sales_number"] &&
            r.data["order_item_id"] === row["order_item_id"],
        )
      )
        return "Duplicate item in this delivery";
    }
    const groupFields =
      kind === "sales"
        ? ["customer_number", "order_date", "project_number", "reference", "remarks"]
        : kind === "historical supplies"
          ? ["customer_number", "supply_date", "project_number", "reference", "remarks"]
          : ["delivery_date", "reference", "remarks"];
    if (
      rows.some(
        (r) =>
          r.id < id &&
          r.data["import_key"] === row["import_key"] &&
          groupKey(r.data) === groupKey(row) &&
          groupFields.some((k) => r.data[k] !== row[k]),
      )
    )
      return "Order or delivery header conflicts with another row";
    return "";
  };
  const checked = rows.map((r) => ({ ...r, error: errorFor(r.data, r.id) }));
  const brokenGroups = new Set(
    checked
      .filter((row) => row.error && (kind !== "historical supplies" || row.selected))
      .map((row) => groupKey(row.data)),
  );
  const valid = checked.filter(
    (row) =>
      row.selected && !row.error && (kind === "products" || !brokenGroups.has(groupKey(row.data))),
  );
  async function load(file: File) {
    setBusy(true);
    setMessage("");
    try {
      const raw = await readWorkbook(file);
      if (!raw.length || schema.some((k) => !Object.hasOwn(raw[0]!, k)))
        throw new Error("Use the template for this import type");
      if (kind === "sales" || kind === "historical supplies") {
        const keys = [
          ...new Set(raw.map((r) => r["import_key"]).filter((key): key is string => !!key)),
        ];
        const existing = new Set<string>();
        for (let start = 0; start < keys.length; start += 40) {
          const data = await getRows<{ import_key: string }>(
            kind === "sales" ? "crm_sales_orders" : "crm_historical_supplies",
            "import_key",
            {
              column: "import_key",
              values: keys.slice(start, start + 40),
            },
          );
          for (const record of data) existing.add(record.import_key);
        }
        setKnownKeys(existing);
      } else if (kind === "deliveries") {
        const orders = await getRows<Sale>("crm_sales_orders");
        setDeliveryOrders(orders.filter((s) => s.status === "confirmed"));
        const items = await getRows<SaleItem>("crm_sales_items");
        setDeliveryItems(items);
        const existing = await getRows<{ order_id: string; import_key: string }>(
          "crm_deliveries",
          "order_id,import_key",
        );
        const lookup = new Map(orders.map((o) => [o.id, o.sales_number]));
        setKnownKeys(new Set(existing.map((d) => `${lookup.get(d.order_id)}/${d.import_key}`)));
      }
      setRows(raw.map((data, id) => ({ id, data, selected: true })));
      setPage(0);
      setEdit(null);
    } catch (e) {
      setRows([]);
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function submit() {
    setBusy(true);
    try {
      if (kind === "products") {
        await crmRpc("crm_import_products", {
          _rows: valid.map(({ data: r }) => ({
            ...r,
            category_id: resolve(r).category!.id,
            units: r["units"]!.split(",").map((x) => x.trim()),
            specifications: JSON.parse(r["specifications"] || "{}"),
          })),
        });
      } else {
        const groups = new Map<
          string,
          {
            order?: string;
            lead_id?: string;
            data: Record<string, unknown>;
            items: Record<string, unknown>[];
          }
        >();
        for (const { data: r } of valid) {
          const match = resolve(r);
          const key = groupKey(r);
          const group = groups.get(key) ?? {
            ...(kind === "deliveries" ? { order: match.order!.id } : {}),
            ...(kind === "historical supplies" ? { lead_id: match.lead!.id } : {}),
            data: {
              import_key: r["import_key"],
              reference: r["reference"],
              remarks: r["remarks"],
              ...(kind === "sales"
                ? {
                    ordered_on: r["order_date"],
                    lead_id: match.lead!.id,
                    project_id: match.project?.id ?? null,
                  }
                : kind === "historical supplies"
                  ? {
                      supplied_on: r["supply_date"],
                      project_id: match.project?.id ?? null,
                      request_id: crypto.randomUUID(),
                    }
                  : { delivered_on: r["delivery_date"] }),
            },
            items: [],
          };
          group.items.push(
            kind === "sales"
              ? {
                  product_id: match.product!.id,
                  quantity: r["quantity"],
                  unit: r["unit"],
                  unit_price: r["unit_price"],
                  discount: r["discount"] || "0",
                }
              : kind === "historical supplies"
                ? {
                    product_id: match.product!.id,
                    quantity: r["quantity"],
                    unit: r["unit"],
                    specifications: JSON.parse(r["specifications"] || "{}"),
                  }
                : { order_item_id: match.item!.id, quantity: r["quantity"] },
          );
          groups.set(key, group);
        }
        await crmRpc(
          kind === "sales"
            ? "crm_import_sales"
            : kind === "historical supplies"
              ? "crm_import_historical_supplies"
              : "crm_import_deliveries",
          {
            _rows: [...groups.values()],
            ...(kind === "historical supplies" ? {} : { _confirm: confirm }),
          },
        );
      }
      const IDs = new Set(valid.map((r) => r.id));
      setRows((prev) => prev.filter((r) => !IDs.has(r.id)));
      setPage(0);
      setMessage(
        `${valid.length} item rows imported. ${rows.length - valid.length} rows skipped or excluded.`,
      );
      await qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("crm-") });
      toast.success("Import completed");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function exportData(type: string) {
    setBusy(true);
    try {
      if (type === "Product catalog")
        await downloadWorkbook("products", [
          ["Code", "Product", "Category", "Units", "Default unit"],
          ...products.map((p) => [
            p.code,
            p.name,
            categories.find((c) => c.id === p.category_id)?.name,
            p.units.join(", "),
            p.default_unit,
          ]),
        ]);
      if (type === "Sales orders") {
        const data = await getRows<Sale>("crm_sales_orders");
        await downloadWorkbook("sales-orders", [
          [
            "Sales ID",
            "Customer number",
            "Project number",
            "Order date",
            "Status",
            "Total (BDT)",
            "Reference",
          ],
          ...data.map((o) => [
            o.sales_number,
            leads.find((l) => l.id === o.lead_id)?.lead_number,
            leads.find((l) => l.id === o.project_id)?.lead_number,
            excelDate(o.ordered_on),
            o.status,
            Number(o.total),
            o.reference,
          ]),
        ]);
      }
      if (type === "Sales order items") {
        const data = await getRows<SaleItem>("crm_sales_items");
        const orders = await getRows<Sale>("crm_sales_orders", "id,sales_number");
        const numbers = new Map(orders.map((o) => [o.id, o.sales_number]));
        await downloadWorkbook("sales-order-items", [
          [
            "Sales ID",
            "Order item ID",
            "Code",
            "Product",
            "Unit",
            "Quantity",
            "Unit price (BDT)",
            "Discount (BDT)",
            "Total (BDT)",
          ],
          ...data.map((i) => [
            numbers.get(i.order_id),
            i.id,
            i.product_code,
            i.product_name,
            i.unit,
            Number(i.quantity),
            Number(i.unit_price),
            Number(i.discount),
            Number(i.line_total),
          ]),
        ]);
      }
      if (type === "Deliveries") {
        const data = await getRows<{
          delivery_number: number;
          delivered_on: string;
          status: string;
          reference: string;
          crm_delivery_items: { order_item_id: string; quantity: number }[];
        }>(
          "crm_deliveries",
          "delivery_number,delivered_on,status,reference,crm_delivery_items(order_item_id,quantity)",
        );
        const items = await getRows<SaleItem>("crm_sales_items", "id,unit");
        await downloadWorkbook("deliveries", [
          [
            "Delivery ID",
            "Delivery date",
            "Status",
            "Challan",
            "Order item ID",
            "Quantity",
            "Unit",
          ],
          ...data.flatMap((d) =>
            d.crm_delivery_items.map((i) => [
              d.delivery_number,
              excelDate(d.delivered_on),
              d.status,
              d.reference,
              i.order_item_id,
              Number(i.quantity),
              items.find((item) => item.id === i.order_item_id)?.unit,
            ]),
          ),
        ]);
      }
      if (type === "Sales reports") {
        const report = await crmRpc<SalesReport>("crm_sales_report");
        await downloadWorkbook("sales-report", [
          ["Product", "Unit", "Ordered", "Supplied", "Remaining", "Total (BDT)"],
          ...report.products.map((p) => [
            p.product_name,
            p.unit,
            Number(p.ordered),
            Number(p.supplied),
            Number(p.remaining),
            Number(p.sales),
          ]),
        ]);
      }
      if (type === "Historical supplies") {
        const records = await getRows<HistoricalSupply>(
          "crm_historical_supplies",
          "*,crm_historical_supply_items(*)",
        );
        await downloadWorkbook("historical-supplies", [
          [
            "Record",
            "Customer number",
            "Project number",
            "Supply date",
            "Reference",
            "Status",
            "Category",
            "Product",
            "Code",
            "Quantity",
            "Unit",
            "Specifications",
            "Remarks",
          ],
          ...records.flatMap((record) =>
            record.crm_historical_supply_items.map((line) => [
              record.import_key ?? record.id,
              leads.find((lead) => lead.id === record.lead_id)?.lead_number,
              leads.find((lead) => lead.id === record.project_id)?.lead_number,
              excelDate(record.supplied_on),
              record.reference,
              record.status,
              line.category_name,
              line.product_name,
              line.product_code,
              Number(line.quantity),
              line.unit,
              JSON.stringify(line.specifications),
              record.remarks,
            ]),
          ),
        ]);
      }
      if (type === "Customer visits") {
        const visits = await getRows<{
          status: string;
          lead_id: string;
          employee_id: string;
          arrived_at: string;
          departed_at: string | null;
          purpose: string;
          outcome: string;
          source: string;
        }>("crm_customer_visits");
        await downloadWorkbook("customer-visits", [
          [
            "Customer number",
            "Employee ID",
            "Arrival (Asia/Dhaka)",
            "Departure (Asia/Dhaka)",
            "Purpose",
            "Outcome",
            "Source",
          ],
          ...visits
            .filter((v) => v.status === "confirmed")
            .map((v) => [
              leads.find((l) => l.id === v.lead_id)?.lead_number,
              v.employee_id,
              new Date(Date.parse(v.arrived_at) + 21600000)
                .toISOString()
                .slice(0, 16)
                .replace("T", " "),
              v.departed_at
                ? new Date(Date.parse(v.departed_at) + 21600000)
                    .toISOString()
                    .slice(0, 16)
                    .replace("T", " ")
                : "",
              v.purpose,
              v.outcome,
              v.source,
            ]),
        ]);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-lg border bg-card p-3">
        <h2 className="font-semibold">Excel imports</h2>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(columns) as Kind[])
            .filter((k) => k !== "products" || me.isOwner)
            .map((k) => (
              <Button
                key={k}
                variant={kind === k ? "default" : "outline"}
                disabled={busy}
                size="sm"
                onClick={() => {
                  setKind(k);
                  setRows([]);
                  setKnownKeys(new Set());
                  setMessage("");
                }}
              >
                {k}
              </Button>
            ))}
        </div>
        {(kind !== "products" || me.isOwner) && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => void downloadWorkbook(`template-${kind}`, [[...schema]])}
            >
              Download template
            </Button>
            <Input
              className="max-w-sm"
              aria-label="Import Excel worksheet"
              type="file"
              accept=".xlsx"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void load(f);
                e.target.value = "";
              }}
            />
          </div>
        )}
        {message && <p role="status">{message}</p>}
        {!!checked.length && (
          <>
            <p className="text-sm">
              {valid.length} ready · {checked.filter((r) => r.error).length} invalid ·{" "}
              {checked.filter((r) => !r.selected).length} excluded
            </p>
            {checked.slice(page * 15, (page + 1) * 15).map((r) => (
              <article key={r.id} className="space-y-2 rounded border p-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label>
                    <input
                      type="checkbox"
                      checked={r.selected}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((row) =>
                            row.id === r.id ? { ...row, selected: e.target.checked } : row,
                          ),
                        )
                      }
                    />{" "}
                    Row {r.id + 2} · {r.data["code"] || r.data["import_key"] || "Missing key"}
                  </label>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEdit(edit === r.id ? null : r.id)}
                  >
                    {edit === r.id ? "Done" : "Edit row"}
                  </Button>
                </div>
                {r.error && <p className="text-destructive">{r.error}</p>}
                {edit === r.id && (
                  <div className="grid gap-2 sm:grid-cols-3">
                    {schema.map((k) => (
                      <label key={k} className="grid gap-1">
                        {k.replaceAll("_", " ")}
                        <Input
                          value={r.data[k] ?? ""}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((row) =>
                                row.id === r.id
                                  ? { ...row, data: { ...row.data, [k]: e.target.value } }
                                  : row,
                              ),
                            )
                          }
                        />
                      </label>
                    ))}
                  </div>
                )}
              </article>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button
                variant="outline"
                disabled={(page + 1) * 15 >= checked.length}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  void downloadWorkbook("skipped-records", [
                    [...schema, "Reason"],
                    ...checked
                      .filter((r) => !valid.some((v) => v.id === r.id))
                      .map((r) => [
                        ...schema.map((k) => r.data[k]),
                        r.error ||
                          (r.selected ? "Another row in this transaction is invalid" : "Excluded"),
                      ]),
                  ])
                }
              >
                Download skipped rows
              </Button>
            </div>
            {(me.isOwner || me.isManager) && (kind === "sales" || kind === "deliveries") && (
              <label className="block text-sm">
                <input
                  type="checkbox"
                  checked={confirm}
                  onChange={(e) => setConfirm(e.target.checked)}
                />{" "}
                Confirm eligible imported records
              </label>
            )}
            <Button disabled={busy || !valid.length} onClick={() => void submit()}>
              Import selected records
            </Button>
          </>
        )}
      </section>
      <section className="space-y-2 rounded-lg border bg-card p-3">
        <h2 className="font-semibold">Excel exports</h2>
        <div className="flex flex-wrap gap-2">
          {[
            "Product catalog",
            "Sales orders",
            "Sales order items",
            "Deliveries",
            "Sales reports",
            "Customer visits",
            "Historical supplies",
          ].map((label) => (
            <Button
              key={label}
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void exportData(label)}
            >
              {label}
            </Button>
          ))}
        </div>
      </section>
      <section className="space-y-2 rounded-lg border bg-card p-3">
        <h2 className="font-semibold">My import history</h2>
        {history.isLoading && <p>Loading history…</p>}
        {history.isError && (
          <p role="alert" className="text-sm text-destructive">
            {history.error.message}
          </p>
        )}
        {history.isSuccess && !history.data.length && (
          <p className="text-sm text-muted-foreground">No completed imports.</p>
        )}
        {history.data?.map((entry, i) => (
          <p key={i} className="text-sm">
            {dhakaDate(new Date(entry.created_at))} · {entry.action.replace("sales.import_", "")} ·{" "}
            {entry.rows} records{entry.confirmed ? " · Confirmed" : ""}
          </p>
        ))}
      </section>
    </div>
  );
}
