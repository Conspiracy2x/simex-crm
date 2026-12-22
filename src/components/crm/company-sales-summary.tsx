import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { crmRpc } from "@/lib/customer-workflows";
import { securedMoney } from "@/lib/secured-money";
import { periodLabel, reportingMonths, type SalesPeriod } from "@/lib/sales-period";
import { cn } from "@/lib/utils";

const Breakdown = lazy(() =>
  import("./company-sales-breakdown").then((m) => ({ default: m.CompanySalesBreakdown })),
);
const keys = ["total", "current", "previous"] as const;

export function CompanySalesSummary() {
  const [selected, setSelected] = useState<SalesPeriod["key"]>("total");
  const [details, setDetails] = useState<SalesPeriod | null>(null);
  const [months, setMonths] = useState(reportingMonths);
  useEffect(() => {
    let timer: number;
    const tick = () => {
      window.clearTimeout(timer);
      const latest = reportingMonths();
      setMonths((current) => (latest.current === current.current ? current : latest));
      const nextBoundary = Date.parse(`${latest.next}T00:00:00+06:00`);
      timer = window.setTimeout(tick, Math.min(3600000, Math.max(50, nextBoundary - Date.now())));
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const query = useQuery({
    queryKey: ["crm-company-sales", months.current],
    queryFn: () => crmRpc<SalesPeriod[]>("crm_company_sales_periods"),
    staleTime: 30000,
    refetchInterval: 60000,
  });
  const period = query.data?.find(
    (candidate) =>
      candidate.key === selected &&
      (selected === "total" || candidate.start_on === months[selected]),
  );
  return (
    <section
      aria-label="Company sales summary"
      className="w-max max-w-full rounded-lg border bg-card shadow-sm"
    >
      <nav aria-label="Sales period" className="grid grid-cols-3 gap-px border-b p-1">
        {keys.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === selected}
            onClick={() => setSelected(key)}
            className={cn(
              "rounded px-1.5 py-1.5 text-[11px] font-medium hover:bg-muted sm:px-2",
              key === selected && "bg-primary text-primary-foreground hover:bg-primary",
            )}
          >
            {periodLabel(key === "total" ? null : months[key])}
          </button>
        ))}
      </nav>
      <div className="flex items-center justify-between gap-2 px-2 py-1.5">
        <div className="min-w-0" aria-live="polite">
          <strong className="block break-words text-sm">
            {period ? securedMoney(period.total) : query.isError ? "Unavailable" : "Loading…"}
          </strong>
          {period && (
            <p className="text-[10px] text-muted-foreground">
              {periodLabel(period.start_on, true)} · {period.orders} orders · {period.customers}{" "}
              customers
            </p>
          )}
        </div>
        {period && (
          <Button
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 px-1.5 text-[11px]"
            onClick={() => setDetails(period)}
          >
            View Details
          </Button>
        )}
      </div>
      {details && (
        <Suspense fallback={null}>
          <Breakdown period={details} close={() => setDetails(null)} />
        </Suspense>
      )}
    </section>
  );
}
