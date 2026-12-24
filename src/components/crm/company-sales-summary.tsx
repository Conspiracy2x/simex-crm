import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { crmRpc } from "@/lib/customer-workflows";
import { securedMoney } from "@/lib/secured-money";
import { periodLabel, reportingMonths, type SalesPeriod } from "@/lib/sales-period";

const Breakdown = lazy(() =>
  import("./company-sales-breakdown").then((m) => ({ default: m.CompanySalesBreakdown })),
);
const keys = ["total", "current", "previous"] as const;

export function CompanySalesSummary() {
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
  return (
    <section aria-label="Company sales summary" className="grid w-full grid-cols-3 gap-1.5">
      {keys.map((key) => {
        const start = key === "total" ? null : months[key];
        const label = periodLabel(start);
        const period = query.data?.find((entry) => entry.key === key && entry.start_on === start);
        const value = period
          ? securedMoney(period.total)
          : query.isError
            ? "Unavailable"
            : query.isPending || query.isFetching
              ? "Loading…"
              : "Unavailable";
        return (
          <button
            key={key}
            type="button"
            onClick={() => (period ? setDetails(period) : void query.refetch())}
            disabled={!period && query.isFetching}
            aria-label={period ? `${label}, ${value}, View sales details` : `${label}, ${value}`}
            className="pointer-events-auto min-w-0 rounded-lg border bg-card px-1.5 py-2 text-left shadow-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:px-2"
          >
            <span className="block text-[10px] font-medium leading-tight text-muted-foreground sm:text-xs">
              {label}
            </span>
            <strong className="mt-1 block break-words text-xs leading-tight tabular-nums sm:text-sm">
              {value}
            </strong>
            <span className="mt-1 hidden text-[10px] text-muted-foreground map-wide:block">
              {period
                ? period.orders
                  ? `${period.orders} sales`
                  : "No confirmed sales"
                : query.isError
                  ? "Retry"
                  : ""}
            </span>
          </button>
        );
      })}
      {details && (
        <Suspense fallback={null}>
          <Breakdown period={details} close={() => setDetails(null)} />
        </Suspense>
      )}
    </section>
  );
}
