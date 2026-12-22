import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { crmRpc } from "@/lib/customer-workflows";
import { securedMoney } from "@/lib/secured-money";

export function CompanySalesSummary() {
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ["crm-company-sales"],
    queryFn: () =>
      crmRpc<{ total: string; months: { month: string; total: string }[] }>("crm_company_sales"),
    staleTime: 30000,
    refetchInterval: 60000,
  });
  return (
    <section
      aria-label="Company sales summary"
      className="max-w-full rounded-lg border bg-card shadow-sm"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-between gap-2"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Total Sales{" "}
        <strong>
          {q.data ? securedMoney(q.data.total) : q.isError ? "Unavailable" : "Loading…"}
        </strong>
        <ChevronDown />
      </Button>
      {open && q.data && (
        <dl className="space-y-1 border-t px-3 py-2 text-xs">
          {q.data.months.map((month) => (
            <div key={month.month} className="flex justify-between gap-4">
              <dt>
                {new Intl.DateTimeFormat("en", {
                  timeZone: "Asia/Dhaka",
                  month: "long",
                  year: "numeric",
                }).format(new Date(month.month))}
              </dt>
              <dd>{securedMoney(month.total)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
