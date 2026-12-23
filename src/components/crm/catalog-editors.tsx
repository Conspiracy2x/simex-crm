import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useWorkflowMutation } from "@/hooks/use-sales-workflow";
import { useSalesCategories } from "@/hooks/use-sales-catalog";
import type { ProductCategory } from "@/lib/customer-workflows";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField } from "./customer-workspace";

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
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{category ? "Edit category" : "Create category"}</DialogTitle>
          <DialogDescription>
            Set the display order and the measurement units available for this category.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const form = new FormData(event.currentTarget);
            const units = [
              ...new Set(
                String(form.get("units"))
                  .split(",")
                  .map((value) => value.trim())
                  .filter(Boolean),
              ),
            ];
            const record = {
              name: String(form.get("name")).trim(),
              display_order: Number(form.get("display_order")),
              active: !category || form.has("active"),
              units,
              specification_keys: category?.specification_keys ?? [],
              description: category?.description ?? null,
              icon: category?.icon ?? null,
            };
            void run<string>(
              "crm_configure_category",
              {
                _id: category?.id ?? null,
                _data: { ...record, keys: record.specification_keys },
              },
              (id) => {
                const saved = { ...record, id };
                qc.setQueryData<ProductCategory[]>(["crm-categories"], (previous) =>
                  [...(previous ?? []).filter((item) => item.id !== id), saved].sort(
                    (a, b) => a.display_order - b.display_order || a.name.localeCompare(b.name),
                  ),
                );
                onSaved?.(saved);
                close();
              },
            );
          }}
        >
          <FormField label="Category name">
            <Input
              name="name"
              defaultValue={category?.name}
              required
              maxLength={100}
              pattern=".*\S.*"
            />
          </FormField>
          <FormField label="Measurement units">
            <Input
              name="units"
              defaultValue={category?.units?.join(", ")}
              placeholder="Use commas to separate units"
            />
          </FormField>
          <p className="text-xs text-muted-foreground">
            Leave units blank to use the standard list.
          </p>
          <FormField label="Display order">
            <Input
              name="display_order"
              type="number"
              defaultValue={category?.display_order ?? 0}
              required
            />
          </FormField>
          {category && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={category.active} /> Active
              category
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

export function ManageSalesCategories({ close }: { close: () => void }) {
  const categories = useSalesCategories();
  const [editor, setEditor] = useState<ProductCategory | "new" | null>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Manage categories</DialogTitle>
          <DialogDescription>Archived categories stay in existing sales records.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <Button type="button" className="w-fit" onClick={() => setEditor("new")}>
            Create category
          </Button>
          {categories.isPending && <p>Loading categories…</p>}
          {categories.isError && (
            <p role="alert">
              Could not load categories.{" "}
              <button onClick={() => void categories.refetch()}>Retry</button>
            </p>
          )}
          {categories.data?.length === 0 && (
            <p className="text-sm text-muted-foreground">No categories yet.</p>
          )}
          <ul className="divide-y">
            {categories.data?.map((category) => (
              <li
                key={category.id}
                className="flex min-w-0 items-center justify-between gap-3 py-2 text-sm"
              >
                <div className="min-w-0">
                  <p className="break-words font-medium">
                    {category.name}{" "}
                    {!category.active && <span className="text-muted-foreground">· Archived</span>}
                  </p>
                  {!!category.units.length && (
                    <p className="break-words text-xs text-muted-foreground">
                      {category.units.join(", ")}
                    </p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setEditor(category)}
                >
                  Edit
                </Button>
              </li>
            ))}
          </ul>
        </div>
        {editor && (
          <CategoryEditor
            category={editor === "new" ? null : editor}
            close={() => setEditor(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
