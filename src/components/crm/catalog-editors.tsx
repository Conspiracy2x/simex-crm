import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWorkflowMutation } from "@/hooks/use-sales-workflow";
import { type Product, type ProductCategory } from "@/lib/customer-workflows";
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

const splitList = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean),
  ),
];

function replaceRecord<T extends { id: string }>(records: T[] | undefined, record: T) {
  return [...(records ?? []).filter((item) => item.id !== record.id), record];
}

export function CategoryEditor({
  category,
  close,
  onSaved,
}: {
  category: ProductCategory | null;
  close: () => void;
  onSaved?: (category: ProductCategory) => void;
}) {
  const { busy, run } = useWorkflowMutation();
  const qc = useQueryClient();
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
            event.stopPropagation();
            const f = new FormData(event.currentTarget);
            const record = {
              name: String(f.get("name")).trim(),
              description: String(f.get("description")).trim() || null,
              specification_keys: splitList(String(f.get("keys"))),
              units: splitList(String(f.get("units"))),
              icon: String(f.get("icon")) || null,
              display_order: Number(f.get("display_order")),
              active: Boolean(onSaved) || f.has("active"),
            };
            void run<string>(
              "crm_configure_category",
              { _id: category?.id ?? null, _data: { ...record, keys: record.specification_keys } },
              (id) => {
                const saved = { ...record, id };
                qc.setQueryData<ProductCategory[]>(["crm-categories"], (previous) =>
                  replaceRecord(previous, saved).sort(
                    (a, b) => a.display_order - b.display_order || a.name.localeCompare(b.name),
                  ),
                );
                onSaved?.(saved);
                close();
              },
            );
          }}
        >
          <FormField label="Name">
            <Input
              name="name"
              defaultValue={category?.name}
              maxLength={100}
              pattern=".*\S.*"
              required
            />
          </FormField>
          <FormField label="Specification names, separated by commas">
            <Input name="keys" defaultValue={category?.specification_keys.join(", ")} />
          </FormField>
          <FormField label="Description">
            <Textarea
              name="description"
              maxLength={2000}
              defaultValue={category?.description ?? ""}
            />
          </FormField>
          <FormField label="Supported units, separated by commas">
            <Input name="units" defaultValue={category?.units?.join(", ") ?? ""} />
          </FormField>
          <div className="grid grid-cols-2 gap-2">
            <FormField label="Icon">
              <select className={compactSelect} name="icon" defaultValue={category?.icon ?? ""}>
                <option value="">Default</option>
                <option value="pipe">Pipeline</option>
                <option value="construction">Construction</option>
                <option value="blocks">Components</option>
                <option value="layers">Layers</option>
                <option value="factory">Factory</option>
                <option value="cog">Machinery</option>
                <option value="briefcase">Services</option>
              </select>
            </FormField>
            <FormField label="Display order">
              <Input
                name="display_order"
                type="number"
                required
                defaultValue={category?.display_order ?? 0}
              />
            </FormField>
          </div>
          {!onSaved && (
            <label className="text-sm">
              <input name="active" type="checkbox" defaultChecked={category?.active ?? true} />{" "}
              Active category
            </label>
          )}
          <Button type="submit" disabled={busy}>
            Save category
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function ProductEditor({
  product,
  categories,
  close,
  initialCategory,
  onSaved,
}: {
  product: Product | null;
  categories: ProductCategory[];
  close: () => void;
  initialCategory?: string;
  onSaved?: (product: Product, category: ProductCategory) => void;
}) {
  const [category, setCategory] = useState(product?.category_id ?? initialCategory ?? "");
  const { busy, run } = useWorkflowMutation();
  const selectedCategory = categories.find((c) => c.id === category);
  const keys = selectedCategory?.specification_keys ?? [];
  const qc = useQueryClient();
  const [unitText, setUnitText] = useState(
    product?.units.join(", ") ?? selectedCategory?.units?.join(", ") ?? "",
  );
  const units = splitList(unitText);
  const [defaultUnit, setDefaultUnit] = useState(product?.default_unit ?? units[0] ?? "");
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
            event.stopPropagation();
            if (!selectedCategory || !units.includes(defaultUnit)) return;
            const f = new FormData(event.currentTarget);
            const record = {
              category_id: selectedCategory.id,
              code: String(f.get("code")).trim().toUpperCase(),
              name: String(f.get("name")).trim(),
              description: String(f.get("description")).trim() || null,
              image_url: String(f.get("image_url")).trim() || null,
              units,
              default_unit: defaultUnit,
              active: Boolean(onSaved) || f.has("active"),
              specifications: Object.fromEntries(
                keys.flatMap((key) => {
                  const value = String(f.get(`spec-${key}`) ?? "").trim();
                  return value ? [[key, value]] : [];
                }),
              ),
            };
            void run<string>(
              "crm_save_product",
              { _id: product?.id ?? null, _data: record },
              (id) => {
                const saved = { ...record, id };
                qc.setQueryData<Product[]>(["crm-products"], (previous) =>
                  replaceRecord(previous, saved).sort((a, b) => a.name.localeCompare(b.name)),
                );
                onSaved?.(saved, selectedCategory);
                close();
              },
            );
          }}
        >
          <FormField label="Product code">
            <Input
              name="code"
              defaultValue={product?.code}
              maxLength={64}
              pattern=".*\S.*"
              required
            />
          </FormField>
          <FormField label="Product name">
            <Input
              name="name"
              defaultValue={product?.name}
              maxLength={160}
              pattern=".*\S.*"
              required
            />
          </FormField>
          <FormField label="Category">
            <select
              className={compactSelect}
              name="category_id"
              value={category}
              onChange={(e) => {
                const chosen = e.target.value;
                setCategory(chosen);
                const allowed = categories.find((item) => item.id === chosen)?.units ?? [];
                if (allowed.length) {
                  const keep = units.filter((unit) => allowed.includes(unit));
                  const next = keep.length ? keep : allowed;
                  setUnitText(next.join(", "));
                  setDefaultUnit(next.includes(defaultUnit) ? defaultUnit : (next[0] ?? ""));
                }
              }}
              required
            >
              <option value="">Select category</option>
              {categories
                .filter((c) => c.active !== false || c.id === product?.category_id)
                .map((c) => (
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
              <Input key={category} name={`spec-${k}`} defaultValue={product?.specifications[k]} />
            </FormField>
          ))}
          {!!selectedCategory?.units?.length && (
            <p className="text-xs text-muted-foreground">
              Category units: {selectedCategory.units.join(", ")}
            </p>
          )}
          <FormField label="Units, separated by commas">
            <Input
              value={unitText}
              onChange={(event) => {
                const value = event.target.value;
                const next = splitList(value);
                event.target.setCustomValidity(
                  next.length ? "" : "Enter at least one measurement unit.",
                );
                setUnitText(value);
                if (!next.includes(defaultUnit)) setDefaultUnit(next[0] ?? "");
              }}
              required
            />
          </FormField>
          <FormField label="Default unit">
            <select
              className={compactSelect}
              value={defaultUnit}
              required
              disabled={!units.length}
              onChange={(event) => setDefaultUnit(event.target.value)}
            >
              <option value="">Select default unit</option>
              {units.map((unit) => (
                <option key={unit}>{unit}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Product image URL">
            <Input name="image_url" type="url" defaultValue={product?.image_url ?? ""} />
          </FormField>
          {!onSaved && (
            <label className="text-sm">
              <input name="active" type="checkbox" defaultChecked={product?.active ?? true} />{" "}
              Active
            </label>
          )}
          <Button type="submit" disabled={busy}>
            Save product
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
