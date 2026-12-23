import { useId, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMe } from "@/hooks/use-me";
import type { useSalesCatalog } from "@/hooks/use-sales-catalog";
import { catalogUnits, type Product, type ProductCategory } from "@/lib/customer-workflows";
import { CategoryEditor, ProductEditor } from "./catalog-editors";
import { compactSelect, FormField } from "./customer-workspace";

type Catalog = ReturnType<typeof useSalesCatalog>;
export type CatalogLine = {
  product_id: string;
  unit: string;
  specifications: Record<string, string>;
};

export function CatalogLineFields({
  catalog,
  value,
  onChange,
}: {
  catalog: Catalog;
  value: CatalogLine;
  onChange: (fields: Partial<CatalogLine>) => void;
}) {
  const me = useMe();
  const [categoryFilter, setCategoryFilter] = useState<string | undefined>();
  const [editor, setEditor] = useState<"category" | "product" | null>(null);
  const categories = catalog.categories.data ?? [];
  const products = catalog.products.data ?? [];
  const activeCategories = categories.filter((category) => category.active !== false);
  const usableProducts = products.filter((product) =>
    activeCategories.some((category) => product.category_id === category.id && product.active),
  );
  const product = products.find((item) => item.id === value.product_id);
  const category = categories.find((item) => item.id === product?.category_id);
  const categoryId = categoryFilter ?? product?.category_id ?? "";
  const units = catalogUnits(product, category);
  const options = usableProducts.filter((item) => !categoryId || item.category_id === categoryId);
  const loading = catalog.categories.isPending || catalog.products.isPending;
  const failed = catalog.categories.isError || catalog.products.isError;

  function selectProduct(item?: Product, itemCategory?: ProductCategory) {
    if (!item) {
      onChange({ product_id: "", unit: "", specifications: {} });
      return;
    }
    const supported = catalogUnits(item, itemCategory);
    onChange({
      product_id: item.id,
      unit: supported.includes(item.default_unit) ? item.default_unit : (supported[0] ?? ""),
      specifications: {},
    });
  }

  function filterCategory(id: string) {
    setCategoryFilter(id);
    if (id && product?.category_id !== id) selectProduct();
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <CatalogChoice
            label="Product category"
            placeholder="All categories"
            value={categoryId}
            disabled={loading || failed}
            options={[
              { id: "", label: "All categories" },
              ...activeCategories.map((item) => ({ id: item.id, label: item.name })),
            ]}
            onChange={filterCategory}
          />
          {(me.isOwner || me.isManager) && (
            <Button
              type="button"
              variant="link"
              className="h-auto w-fit p-0 text-sm"
              onClick={() => setEditor("category")}
            >
              + Create Category
            </Button>
          )}
        </div>
        <div className="grid content-start gap-1.5">
          <CatalogChoice
            label="Product"
            placeholder={loading ? "Loading products…" : "Select product"}
            value={value.product_id}
            selection={product ? `${product.code} · ${product.name}` : undefined}
            disabled={loading || failed || !options.length}
            options={options.map((item) => ({ id: item.id, label: `${item.code} · ${item.name}` }))}
            onChange={(id) => {
              const selected = options.find((item) => item.id === id);
              selectProduct(
                selected,
                activeCategories.find((item) => item.id === selected?.category_id),
              );
            }}
          />
          {me.isOwner && (
            <Button
              type="button"
              variant="link"
              className="h-auto w-fit p-0 text-sm"
              disabled={
                catalog.categories.isPending ||
                catalog.categories.isError ||
                !activeCategories.length
              }
              onClick={() => setEditor("product")}
            >
              + Create Product
            </Button>
          )}
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          The product catalog could not be loaded.{" "}
          <Button
            type="button"
            variant="link"
            className="h-auto p-0"
            onClick={() => {
              void catalog.categories.refetch();
              void catalog.products.refetch();
            }}
          >
            Retry
          </Button>
        </p>
      )}
      {!loading && !failed && !options.length && (
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          {usableProducts.length
            ? "No products in this category."
            : "No active products in the catalog."}{" "}
          {!activeCategories.length && (me.isOwner || me.isManager)
            ? "Create a category to get started."
            : me.isOwner
              ? "Create a product to add it to this item."
              : "Ask a catalog administrator to add a product."}
        </p>
      )}
      <FormField label="Unit">
        <select
          className={compactSelect}
          required
          disabled={!product || !units.length}
          value={value.unit}
          onChange={(event) => onChange({ unit: event.target.value })}
        >
          <option value="">{product ? "Select unit" : "Select a product first"}</option>
          {units.map((unit) => (
            <option key={unit}>{unit}</option>
          ))}
        </select>
      </FormField>
      {product && !units.length && (
        <p className="text-sm text-destructive">This product has no available measurement units.</p>
      )}
      {!!category?.specification_keys.length && (
        <div className="grid gap-3 sm:grid-cols-2">
          {category.specification_keys.map((key) => (
            <FormField key={key} label={key}>
              <Input
                value={value.specifications[key] ?? ""}
                placeholder={product?.specifications[key]}
                onChange={(event) => {
                  const specifications = { ...value.specifications };
                  if (event.target.value) specifications[key] = event.target.value;
                  else delete specifications[key];
                  onChange({ specifications });
                }}
              />
            </FormField>
          ))}
        </div>
      )}
      {editor === "category" && (
        <CategoryEditor
          category={null}
          close={() => setEditor(null)}
          onSaved={(saved) => filterCategory(saved.id)}
        />
      )}
      {editor === "product" && (
        <ProductEditor
          product={null}
          categories={activeCategories}
          initialCategory={
            activeCategories.some((item) => item.id === categoryId) ? categoryId : ""
          }
          close={() => setEditor(null)}
          onSaved={(saved, savedCategory) => {
            setCategoryFilter(savedCategory.id);
            selectProduct(saved, savedCategory);
          }}
        />
      )}
    </div>
  );
}

function CatalogChoice({
  label,
  value,
  selection,
  placeholder,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  selection?: string | undefined;
  placeholder: string;
  options: { id: string; label: string }[];
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const labelId = useId();
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-1.5">
      <label id={labelId} htmlFor={triggerId} className="text-sm font-medium">
        {label}
      </label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={triggerId}
            aria-labelledby={`${labelId} ${triggerId}`}
            type="button"
            variant="outline"
            disabled={disabled}
            className="h-10 min-w-0 justify-between gap-2 font-normal"
          >
            <span className="truncate">
              {selection ?? options.find((option) => option.id === value)?.label ?? placeholder}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-44 p-0">
          <Command>
            <CommandInput
              aria-label={`Search ${label.toLowerCase()}`}
              placeholder={`Search ${label.toLowerCase()}…`}
            />
            <CommandList>
              <CommandEmpty>No matches.</CommandEmpty>
              <CommandGroup>
                {options.map((option) => (
                  <CommandItem
                    key={option.id}
                    value={option.id || "all"}
                    keywords={[option.label]}
                    onSelect={() => {
                      onChange(option.id);
                      setOpen(false);
                    }}
                  >
                    <Check
                      className="size-4 shrink-0"
                      aria-hidden="true"
                      style={{ visibility: option.id === value ? "visible" : "hidden" }}
                    />
                    <span className="break-words">{option.label}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
