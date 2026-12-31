import { SalesProductInput } from "./sales-product-input";
import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useMe } from "@/hooks/use-me";
import { useSalesCategories } from "@/hooks/use-sales-catalog";
import { hasSalesOrder, inspectSalesOrder, readSale, saveSalesOrder } from "@/lib/sales-order";
import { SalesOrderFields } from "./sales-order-document";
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
import { crmRpc, dhakaDate } from "@/lib/customer-workflows";
import { formatSecuredBdt } from "@/lib/secured-money";
import { salesCustomersOptions, type SalesRecord } from "@/lib/sales-records";
import { CategoryEditor } from "./catalog-editors";
import { compactSelect, FormField } from "./customer-workspace";

type Item = {
  key: string;
  id?: string;
  category_id: string;
  product_name: string;
  quantity: string;
  unit: string;
  value: string;
  description: string;
  unknown: boolean;
};
const blank = (): Item => ({
  key: crypto.randomUUID(),
  category_id: "",
  product_name: "",
  quantity: "",
  unit: "",
  value: "",
  description: "",
  unknown: false,
});

export function AddSale({
  customer,
  record,
  close,
}: {
  customer?: { id: string; label: string };
  record?: SalesRecord;
  close: () => void;
}) {
  const me = useMe();
  const [request] = useState(() => crypto.randomUUID());
  const [lead, setLead] = useState(record?.lead_id ?? customer?.id ?? "");
  const [date, setDate] = useState(record?.sales_date ?? dhakaDate());
  const [historical, setHistorical] = useState(record?.historical ?? false);
  const [remarks, setRemarks] = useState(record?.remarks ?? "");
  const [rows, setRows] = useState<Item[]>(
    () =>
      record?.items.map((item) => ({
        ...item,
        key: item.id,
        category_id: item.category_id ?? "",
        description: item.description ?? "",
        value: item.value ?? "",
        unknown: item.value === null,
      })) ?? [blank()],
  );
  const [categoryTarget, setCategoryTarget] = useState("");
  const categories = useSalesCategories();
  const customers = useQuery({ ...salesCustomersOptions, enabled: !customer && !record });
  const defaults = useQuery({
    queryKey: ["crm-sales-units"],
    queryFn: () => crmRpc<string[]>("crm_sales_unit_defaults"),
  });
  const qc = useQueryClient();
  const [working, setWorking] = useState(record);
  const [reference, setReference] = useState(
    record?.sales_order_pending?.reference ?? record?.sales_order_number ?? "",
  );
  const [document, setDocument] = useState<File | null>(null);
  const [stage, setStage] = useState("");
  const [saveError, setSaveError] = useState("");
  const locked = useRef(false);
  const busy = !!stage;
  const legacy = record?.source === "historical";
  const canApprove = record
    ? record.can_approve && record.recorded_by === me.id
    : me.isOwner || me.isManager;
  const patch = (key: string, value: Partial<Item>) =>
    setRows((previous) =>
      previous.map((item) => (item.key === key ? { ...item, ...value } : item)),
    );
  const totals = rows.flatMap((row) => {
    const value = row.unknown || legacy ? null : moneyInput(row.value);
    return value === null ? [] : [value];
  });
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? "draft";
    const items = rows.map(({ key: _, value, unknown, ...item }) => ({
      ...item,
      product_name: item.product_name.trim(),
      value: (historical && unknown) || legacy ? null : value.trim(),
    }));
    const invalid = items.findIndex(
      (item) =>
        !item.product_name ||
        !item.category_id ||
        !item.unit ||
        !/^\d+(?:\.\d{1,6})?$/.test(item.quantity) ||
        Number(item.quantity) <= 0 ||
        (item.value !== null && moneyInput(item.value) === null),
    );
    if (!lead || invalid >= 0) {
      toast.error(
        invalid >= 0
          ? `Check the product, quantity, unit and value for item ${invalid + 1}.`
          : "Select a customer.",
      );
      return;
    }
    if (
      !legacy &&
      ((action !== "draft" &&
        (!reference.trim() ||
          (!document && !working?.sales_order_document && !working?.sales_order_pending))) ||
        (document && !reference.trim()))
    ) {
      setSaveError(
        "Enter a sales order number and select a sales order document before submission or approval.",
      );
      return;
    }
    locked.current = true;
    setSaveError("");
    setStage("Saving sale…");
    let savedId = working?.id;
    try {
      if (document && !legacy) await inspectSalesOrder(document);
      savedId = await crmRpc<string>("crm_save_simple_sale", {
        _id: working?.id ?? null,
        _data: {
          lead_id: lead,
          sales_date: date,
          historical,
          remarks,
          request_id: request,
          source: record?.source ?? "sale",
          expected_updated_at: working?.updated_at,
        },
        _items: items,
        _action: legacy ? action : "draft",
      });
      if (!legacy) {
        let saved = await readSale(savedId);
        setWorking(saved);
        // An idempotent retry can return an already committed sale after a lost response.
        if (["submitted", "confirmed"].includes(saved.status)) {
          toast.success("Sale already saved");
          close();
          return;
        }
        await saveSalesOrder(saved, reference, document, setStage);
        saved = await readSale(savedId);
        setWorking(saved);
        setDocument(null);
        if (action !== "draft") {
          if (!hasSalesOrder(saved)) throw new Error("Sales order details are incomplete.");
          setStage(action === "confirm" ? "Approving sale…" : "Submitting sale…");
          await crmRpc("crm_transition_sale", { _id: savedId, _action: action });
        }
      }
      toast.success("Saved");
      close();
    } catch (error) {
      setSaveError(
        (error as Error).message +
          (savedId && !legacy
            ? " The sale is saved as a draft or returned record if submission was not completed. Retry here or open it from Sales."
            : ""),
      );
      if (savedId && !legacy) {
        try {
          setWorking(await readSale(savedId));
        } catch {
          /* keep the last known revision */
        }
      }
    } finally {
      await Promise.all(
        ["crm-sales", "crm-company-sales", "crm-pipeline", "crm-member-activity"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
      locked.current = false;
      setStage("");
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{record ? "Edit sale" : "Add sale"}</DialogTitle>
          <DialogDescription>
            Record what the customer purchased and the total value in BDT.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid min-w-0 gap-4">
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <FormField label="Customer">
              {customer || record || working ? (
                <Input
                  readOnly
                  value={customer?.label ?? record?.customer ?? working?.customer ?? "Customer"}
                />
              ) : (
                <select
                  className={compactSelect}
                  value={lead}
                  required
                  onChange={(event) => setLead(event.target.value)}
                >
                  <option value="">
                    {customers.isPending ? "Loading customers…" : "Select customer"}
                  </option>
                  {customers.data?.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
            {customers.isError && !customer && !record && (
              <p role="alert">
                Could not load customers.{" "}
                <button type="button" onClick={() => void customers.refetch()}>
                  Retry
                </button>
              </p>
            )}
            {categories.data?.every((category) => !category.active) && !record && (
              <p className="text-sm text-muted-foreground">
                {me.isOwner || me.isManager
                  ? "Create a category to start recording sales."
                  : "Ask a Manager or Developer to create a product category."}
              </p>
            )}
            {defaults.isError && (
              <p role="alert" className="text-sm text-destructive">
                Could not load standard measurement units.{" "}
                <button type="button" onClick={() => void defaults.refetch()}>
                  Retry
                </button>
              </p>
            )}
            {categories.isError && (
              <p role="alert">
                Could not load categories.{" "}
                <button type="button" onClick={() => void categories.refetch()}>
                  Retry
                </button>
              </p>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={historical || legacy}
                disabled={legacy}
                onChange={(event) => {
                  setHistorical(event.target.checked);
                  if (!event.target.checked)
                    setRows((previous) => previous.map((item) => ({ ...item, unknown: false })));
                }}
              />
              Historical record
            </label>
            {!legacy && (
              <SalesOrderFields
                reference={reference}
                setReference={setReference}
                file={document}
                setFile={setDocument}
                record={working}
                disabled={busy}
              />
            )}
            {rows.map((item, index) => {
              const category = categories.data?.find(
                (candidate) => candidate.id === item.category_id,
              );
              const allowed = category?.units.length ? category.units : (defaults.data ?? []);
              const units = [
                ...new Set([...allowed, ...(item.id && item.unit ? [item.unit] : [])]),
              ];
              const availableCategories =
                categories.data?.filter(
                  (option) => option.active || option.id === item.category_id,
                ) ?? [];
              return (
                <fieldset key={item.key} className="grid min-w-0 gap-3 rounded-md border px-3 pb-3">
                  <legend className="px-1 text-sm font-medium">Item {index + 1}</legend>
                  <FormField label="Product category">
                    <select
                      className={compactSelect}
                      value={item.category_id}
                      disabled={!availableCategories.length}
                      required
                      onChange={(event) => {
                        patch(item.key, { category_id: event.target.value, unit: "" });
                      }}
                    >
                      <option value="">
                        {categories.isPending
                          ? "Loading categories…"
                          : availableCategories.length
                            ? "Select category"
                            : "No categories available"}
                      </option>
                      {availableCategories.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.name}
                          {option.active ? "" : " (Archived)"}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  {(me.isAdmin || me.isManager) && (
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto w-fit p-0"
                      onClick={() => setCategoryTarget(item.key)}
                    >
                      + Create Category
                    </Button>
                  )}
                  <SalesProductInput
                    value={item.product_name}
                    category={item.category_id}
                    onChange={(product_name) => patch(item.key, { product_name })}
                    onSelect={(suggestion) => {
                      const category = availableCategories.find(
                        (option) => option.id === suggestion.category_id,
                      );
                      const allowedUnits = category?.units.length
                        ? category.units
                        : (defaults.data ?? []);
                      patch(item.key, {
                        product_name: suggestion.name,
                        category_id: category?.id ?? item.category_id,
                        unit:
                          suggestion.unit && allowedUnits.includes(suggestion.unit)
                            ? suggestion.unit
                            : allowedUnits.includes(item.unit)
                              ? item.unit
                              : "",
                      });
                    }}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <FormField label="Quantity">
                      <Input
                        inputMode="decimal"
                        required
                        value={item.quantity}
                        maxLength={19}
                        placeholder="0"
                        onChange={(event) => patch(item.key, { quantity: event.target.value })}
                      />
                    </FormField>
                    <FormField label="Measurement unit">
                      <select
                        className={compactSelect}
                        value={item.unit}
                        required
                        onChange={(event) => patch(item.key, { unit: event.target.value })}
                      >
                        <option value="">Select unit</option>
                        {units.map((unit) => (
                          <option key={unit}>{unit}</option>
                        ))}
                      </select>
                    </FormField>
                  </div>
                  {historical && !legacy && (
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={item.unknown}
                        onChange={(event) => patch(item.key, { unknown: event.target.checked })}
                      />
                      Sales value unknown
                    </label>
                  )}
                  {item.unknown || legacy ? (
                    <p className="text-sm text-muted-foreground">Value Not Recorded</p>
                  ) : (
                    <FormField label="Total item value (BDT)">
                      <Input
                        inputMode="decimal"
                        required
                        value={item.value}
                        maxLength={25}
                        placeholder="0.00"
                        onChange={(event) => patch(item.key, { value: event.target.value })}
                      />
                    </FormField>
                  )}
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted-foreground">
                      Additional description
                    </summary>
                    <Textarea
                      aria-label={`Additional description for item ${index + 1}`}
                      className="mt-2"
                      value={item.description}
                      maxLength={2000}
                      onChange={(event) => patch(item.key, { description: event.target.value })}
                    />
                  </details>
                  {rows.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-fit"
                      onClick={() =>
                        setRows((previous) => previous.filter((row) => row.key !== item.key))
                      }
                    >
                      Remove item
                    </Button>
                  )}
                </fieldset>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                disabled={rows.length >= 200}
                onClick={() => setRows((previous) => [...previous, blank()])}
              >
                Add Another Item
              </Button>
              <output className="text-sm font-semibold">
                Total BDT{" "}
                {totals.length
                  ? formatSecuredBdt(totals.reduce((sum, amount) => sum + amount, 0n))
                  : "—"}
              </output>
            </div>
            <FormField label="Sales date">
              <Input
                type="date"
                value={date}
                max={dhakaDate()}
                required
                onChange={(event) => setDate(event.target.value)}
              />
            </FormField>
            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">Remarks</summary>
              <Textarea
                aria-label="Remarks"
                className="mt-2"
                value={remarks}
                maxLength={5000}
                onChange={(event) => setRemarks(event.target.value)}
              />
            </details>
            {saveError && (
              <p role="alert" className="text-sm text-destructive">
                {saveError}
              </p>
            )}
            {stage && (
              <div role="status" aria-live="polite" className="text-sm text-muted-foreground">
                {stage}
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className="h-full w-1/2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" value="draft" variant="outline" disabled={busy}>
                Save Draft
              </Button>
              <Button type="submit" value="submit" disabled={busy}>
                Submit for Approval
              </Button>
              {canApprove && (
                <Button type="submit" value="confirm" variant="outline" disabled={busy}>
                  Save and Approve
                </Button>
              )}
            </div>
          </fieldset>
        </form>
        {categoryTarget && (
          <CategoryEditor
            category={null}
            close={() => setCategoryTarget("")}
            onSaved={(category) =>
              patch(categoryTarget, { category_id: category.id, unit: category.units[0] ?? "" })
            }
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function moneyInput(value: string): bigint | null {
  if (!/^\d{1,22}(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(".");
  return BigInt(whole! + fraction.padEnd(2, "0"));
}
