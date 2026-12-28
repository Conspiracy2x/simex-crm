import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { crmRpc } from "@/lib/customer-workflows";
import { useMe } from "@/hooks/use-me";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type ProductSuggestion = {
  name: string;
  category_id: string;
  category: string;
  unit: string | null;
};

export function SalesProductInput({
  value,
  category,
  onChange,
  onSelect,
}: {
  value: string;
  category: string;
  onChange: (value: string) => void;
  onSelect: (suggestion: ProductSuggestion) => void;
}) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const normalized = value.trim();
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => setTerm(normalized), 250);
    return () => window.clearTimeout(timer);
  }, [open, normalized]);
  const suggestions = useQuery({
    queryKey: ["crm-sales", "suggestions", me.profile.organization_id, me.id, term, category],
    enabled: open && normalized === term && term.length >= 2,
    staleTime: 30_000,
    queryFn: ({ signal }) =>
      crmRpc<ProductSuggestion[]>(
        "crm_sale_product_suggestions",
        { _term: term, _category: category || null },
        signal,
      ),
  });
  const visible = open && term.length >= 2 && term === normalized;
  return (
    <div
      className="grid min-w-0 gap-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <label className="grid gap-1.5 text-sm">
        <span className="font-medium">Product name or description</span>
        <Input
          value={value}
          maxLength={160}
          required
          pattern=".*\S.*"
          autoComplete="off"
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setOpen(true);
            onChange(event.target.value);
          }}
        />
      </label>
      {visible && !!suggestions.data?.length && (
        <ul
          aria-label="Previously sold products"
          className="min-w-0 divide-y rounded-md border bg-card"
        >
          {suggestions.data.map((row) => (
            <li key={row.name}>
              <Button
                size="sm"
                type="button"
                variant="ghost"
                className="h-auto w-full min-w-0 flex-col items-start gap-0.5 whitespace-normal px-2 py-1.5 text-left [overflow-wrap:anywhere]"
                onClick={() => {
                  onSelect(row);
                  setOpen(false);
                }}
              >
                <span>{row.name}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {row.category}
                  {row.unit ? ` · ${row.unit}` : ""}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {visible && suggestions.isError && (
        <p role="status" className="text-xs text-muted-foreground">
          Suggestions unavailable. You can still enter the product manually.
        </p>
      )}
    </div>
  );
}
