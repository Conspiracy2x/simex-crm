import { CustomerLogo } from "./customer-logo";
import { CompanyCategoryLabel } from "./company-category-label";
import { cn } from "@/lib/utils";

export function LeadHeading({
  lead,
  as: Heading = "span",
  showCategory = false,
  logo,
}: {
  lead: { name: string; company_name: string | null; company_category_id?: string | null };
  showCategory?: boolean;
  logo?: string | null;
  as?: "span" | "h1" | "h2";
}) {
  const company = lead.company_name?.trim();
  const isDetail = Heading !== "span";

  const text = (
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
  return logo === undefined ? (
    text
  ) : (
    <span className="flex min-w-0 items-start gap-2">
      <CustomerLogo
        name={company || lead.name}
        path={logo}
        className={isDetail ? "size-11" : "size-8"}
      />
      <span className="min-w-0">{text}</span>
    </span>
  );
}
