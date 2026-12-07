import { useCompanyCategories } from "@/hooks/use-company-categories";
import { categoryIcon } from "@/lib/company-categories";
import { cn } from "@/lib/utils";

export function CompanyCategoryLabel({ id, className }: { id: string | null; className?: string }) {
  const { data } = useCompanyCategories();
  const category = data?.find((item) => item.id === id);
  if (id && !category) return null;
  const Icon = categoryIcon(category?.icon);
  return (
    <span
      className={cn(
        "mt-1 inline-flex max-w-full items-center gap-1.5 text-xs text-muted-foreground",
        className,
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">{category?.name ?? "Uncategorized"}</span>
    </span>
  );
}
