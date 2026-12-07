import { useState, type FormEvent } from "react";
import { Plus, Pencil } from "lucide-react";
import { toast } from "sonner";
import {
  categoryDb,
  useCompanyCategories,
  useRefreshCompanyCategories,
} from "@/hooks/use-company-categories";
import { useMe } from "@/hooks/use-me";
import {
  categoryIcon,
  COMPANY_CATEGORY_ICONS,
  type CompanyCategory,
} from "@/lib/company-categories";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Draft = Pick<CompanyCategory, "name" | "icon" | "display_order" | "active"> & { id?: string };
const blank: Draft = { name: "", icon: "building", display_order: 1000, active: true };

export function CompanyCategoryManager() {
  const me = useMe();
  const categories = useCompanyCategories();
  const refresh = useRefreshCompanyCategories();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  if (!me.isAdmin) return null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !draft.name.trim()) return;
    setSaving(true);
    const { id, ...fields } = draft;
    const payload = { ...fields, name: fields.name.trim() };
    try {
      const table = categoryDb.from("company_categories");
      const { error } = await (id
        ? table.update(payload).eq("id", id).select("id").single()
        : table.insert({ ...payload, organization_id: me.profile.organization_id }));
      if (error) throw error;
      await refresh();
      setDraft(null);
      toast.success(id ? "Category updated" : "Category created");
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      toast.error(
        code === "23505"
          ? "A category with that name already exists."
          : code === "23514"
            ? "Use a valid category name and display order."
            : "Company category could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) setDraft(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          Manage categories
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogTitle>Company categories</DialogTitle>
        <DialogDescription>
          Inactive categories stay on existing leads and cannot be assigned to new ones.
        </DialogDescription>
        {categories.isError && (
          <p role="alert" className="text-sm text-destructive">
            Categories could not be loaded.
          </p>
        )}
        {draft ? (
          <form onSubmit={save} className="grid gap-3">
            <label className="grid gap-1 text-sm">
              Category name
              <Input
                value={draft.name}
                maxLength={80}
                required
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </label>
            <fieldset>
              <legend className="mb-1 text-sm">Category icon</legend>
              <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-7">
                {Object.entries(COMPANY_CATEGORY_ICONS).map(([key, Icon]) => (
                  <Button
                    key={key}
                    type="button"
                    size="icon"
                    variant={draft.icon === key ? "default" : "outline"}
                    aria-label={key.replace("_", " ")}
                    title={key.replace("_", " ")}
                    aria-pressed={draft.icon === key}
                    onClick={() => setDraft({ ...draft, icon: key as CompanyCategory["icon"] })}
                  >
                    <Icon />
                  </Button>
                ))}
              </div>
            </fieldset>
            <label className="grid gap-1 text-sm">
              Display order
              <Input
                type="number"
                min={0}
                max={9999}
                required
                value={draft.display_order}
                onChange={(e) => setDraft({ ...draft, display_order: Number(e.target.value) })}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.active}
                onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
              />{" "}
              Active
            </label>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                type="button"
                onClick={() => setDraft(null)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !draft.name.trim()}>
                Save category
              </Button>
            </div>
          </form>
        ) : (
          <>
            <Button className="justify-self-start" size="sm" onClick={() => setDraft(blank)}>
              <Plus /> Add category
            </Button>
            <ul className="divide-y rounded-md border">
              {categories.data?.map((category) => {
                const Icon = categoryIcon(category.icon);
                return (
                  <li key={category.id} className="flex items-center gap-3 px-3 py-1.5">
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 break-words text-sm">{category.name}</span>
                    {!category.active && (
                      <span className="text-xs text-muted-foreground">Inactive</span>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Edit ${category.name}`}
                      onClick={() =>
                        setDraft({
                          id: category.id,
                          name: category.name,
                          icon: category.icon,
                          display_order: category.display_order,
                          active: category.active,
                        })
                      }
                    >
                      <Pencil />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
