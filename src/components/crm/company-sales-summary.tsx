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
    <section aria-label="Company sales summary" className="grid w-full min-w-0 grid-cols-3 gap-2">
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
            title={securedMoney(period?.total, true)}
            disabled={!period && query.isFetching}
            aria-label={period ? `${label}, ${value}, View sales details` : `${label}, ${value}`}
            className="map-dashboard-surface map-sales-card pointer-events-auto grid min-w-0 grid-cols-1 grid-rows-[auto_1fr_auto] gap-1 px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring map-wide:px-1.5"
          >
            <span className="min-w-0 text-[10px] font-medium leading-tight text-muted-foreground [overflow-wrap:anywhere] map-wide:text-[11px]">
              {label}
            </span>
            <strong
              className={`min-w-0 self-start text-[clamp(.73rem,3.2vw,.9rem)] font-semibold leading-tight tabular-nums [overflow-wrap:anywhere] map-wide:text-[13px] ${key === "total" ? "text-primary" : ""}`}
            >
              {value}
            </strong>
            <span className="min-w-0 text-[10px] leading-tight text-muted-foreground [overflow-wrap:anywhere]">
              {period
                ? `${period.orders} ${period.orders === 1 ? "sale" : "sales"}`
                : query.isError
                  ? "Retry"
                  : " "}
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
