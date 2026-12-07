import { CompanyCategoryLabel } from "./company-category-label";
import { cn } from "@/lib/utils";

export function LeadHeading({
  lead,
  as: Heading = "span",
  showCategory = false,
}: {
  lead: { name: string; company_name: string | null; company_category_id?: string | null };
  showCategory?: boolean;
  as?: "span" | "h1" | "h2";
}) {
  const company = lead.company_name?.trim();
  const isDetail = Heading !== "span";

  return (
    <>
      <Heading
        className={cn(
          "block font-bold wrap-anywhere",
          isDetail ? "text-lg leading-snug" : "text-sm",
        )}
      >
        {company || lead.name}
      </Heading>
      {company && (
        <span
          className={cn(
            "block font-normal text-muted-foreground wrap-anywhere",
            isDetail ? "text-sm" : "text-xs",
          )}
        >
          {lead.name}
        </span>
      )}
      {showCategory && <CompanyCategoryLabel id={lead.company_category_id ?? null} />}
    </>
  );
}
