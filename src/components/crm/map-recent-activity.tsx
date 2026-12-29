import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMe } from "@/hooks/use-me";
import { recentSalesOptions } from "@/lib/sales-records";
import { securedMoney } from "@/lib/secured-money";
import { formatQuantity } from "@/lib/quantity-format";
import type { RecentLead } from "@/hooks/use-leads";
import { useCustomerLogos } from "@/lib/customer-logos";
import { formatDistanceToNowStrict } from "date-fns";
import { dhakaTime } from "@/lib/customer-workflows";
import { CustomerLogo } from "./customer-logo";
import { MAP_CONTROL } from "./map-floating-controls";

const rowClass =
  "map-recent-row flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

function RecentTime({ value }: { value: string }) {
  return (
    <time
      dateTime={value}
      className="block min-w-0 max-w-[5rem] shrink-0 truncate text-[10px] text-muted-foreground"
      title={dhakaTime(value, true)}
    >
      {formatDistanceToNowStrict(new Date(value), { addSuffix: true })}
    </time>
  );
}

function RecentCard({
  title,
  action,
  children,
}: {
  title: string;
  action: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="map-dashboard-recent-card map-dashboard-surface pointer-events-auto min-w-0 px-2 py-1"
    >
      <div className="map-recent-heading flex items-center justify-between gap-2 px-1">
        <h2 className="min-w-0 text-sm font-medium">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function MapRecentActivity({
  leads,
  count,
  mobilePipeline,
  onSelect,
  loading,
  error,
  retry,
}: {
  leads: readonly RecentLead[] | undefined;
  count: number | undefined;
  mobilePipeline: (close: () => void) => ReactNode;
  onSelect: (id: string) => void;
  loading: boolean;
  error: boolean;
  retry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const recent = leads ?? [];
  const me = useMe();
  const sales = useQuery(recentSalesOptions(me.profile.organization_id, me.id));
  const logos = useCustomerLogos([
    ...recent.map((lead) => lead.id),
    ...(sales.data ?? []).map((sale) => sale.lead_id),
  ]);
  const viewAllLeads = (
    <Button asChild variant="link" size="sm" className="h-8 shrink-0 px-1 text-xs font-medium">
      <Link to="/leads" search={{ created: "recent" }}>
        View All
      </Link>
    </Button>
  );
  const viewAllSales = (
    <Button asChild variant="link" size="sm" className="h-8 shrink-0 px-1 text-xs font-medium">
      <Link to="/sales" onClick={() => setOpen(false)}>
        View All
      </Link>
    </Button>
  );
  const leadsBody = error ? (
    <Button size="sm" variant="ghost" onClick={retry}>
      Couldn’t load leads · Retry
    </Button>
  ) : loading ? (
    <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      Loading recent leads…
    </p>
  ) : !recent.length ? (
    <p className="px-2 pb-2 text-xs text-muted-foreground">
      Recently created leads will appear here.
    </p>
  ) : (
    <ul>
      {recent.map((lead) => {
        const title = lead.company_name?.trim() || lead.name;
        return (
          <li className="border-t first:border-t-0" key={lead.id}>
            <button
              type="button"
              className={rowClass}
              onClick={() => {
                setOpen(false);
                onSelect(lead.id);
              }}
            >
              <CustomerLogo name={title} path={logos.data?.[lead.id] ?? null} className="size-7" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium leading-tight" title={title}>
                  {title}
                </span>
                {title !== lead.name && (
                  <span
                    className="block truncate text-[11px] leading-tight text-muted-foreground"
                    title={lead.name}
                  >
                    {lead.name}
                  </span>
                )}
              </span>
              <RecentTime value={lead.created_at} />
            </button>
          </li>
        );
      })}
    </ul>
  );
  const leadCount =
    count == null ? null : (
      <p className="map-recent-count px-1.5 text-xs text-muted-foreground">
        {count.toLocaleString()} accessible {count === 1 ? "lead" : "leads"}
      </p>
    );
  const salesBody = sales.isError ? (
    <Button size="sm" variant="ghost" onClick={() => void sales.refetch()}>
      Couldn’t load sales · Retry
    </Button>
  ) : sales.isPending ? (
    <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      Loading confirmed sale…
    </p>
  ) : !sales.data.length ? (
    <p className="px-2 pb-2 text-xs text-muted-foreground">Confirmed sales will appear here.</p>
  ) : (
    <ul>
      {sales.data.map((sale) => (
        <li className="border-t first:border-t-0" key={sale.id}>
          <Link
            to="/sales"
            search={{ order: sale.id }}
            onClick={() => setOpen(false)}
            className={rowClass}
          >
            <CustomerLogo
              name={sale.customer}
              path={logos.data?.[sale.lead_id] ?? null}
              className="size-7"
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium" title={sale.customer}>
                {sale.customer}
              </span>
              {sale.product_name && (
                <span className="block text-[11px] leading-tight text-muted-foreground [overflow-wrap:anywhere]">
                  <span className="block truncate" title={sale.product_name}>
                    {sale.product_name}
                  </span>
                  {formatQuantity(sale.quantity, sale.unit ?? undefined)}
                  {sale.item_count > 1 && <span> · +{sale.item_count - 1} more</span>}
                </span>
              )}
            </span>
            <span className="min-w-0 max-w-[42%] text-right">
              <span className="block text-xs font-medium tabular-nums [overflow-wrap:anywhere]">
                {securedMoney(sale.total)}
              </span>
              <RecentTime value={sale.created_at} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <div className="map-dashboard-recent-preview hidden min-w-0 grid-cols-1 gap-2 map-wide:grid">
        <RecentCard title="Recently Added Leads" action={viewAllLeads}>
          {leadCount}
          {leadsBody}
        </RecentCard>
        <RecentCard title="Latest Sale" action={viewAllSales}>
          {salesBody}
        </RecentCard>
      </div>
      <SheetTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          aria-label="Recent activity"
          className={`${MAP_CONTROL} map-mobile-shortcut pointer-events-auto justify-self-end map-wide:hidden`}
        >
          <History aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] rounded-t-xl pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <SheetTitle>Recent Activity</SheetTitle>
        <SheetDescription>Newly created leads and confirmed sales you can access.</SheetDescription>
        <Tabs defaultValue="leads" className="mt-3">
          <TabsList className="grid w-full grid-cols-3">
            <TabsTrigger value="leads">Recent Leads</TabsTrigger>
            <TabsTrigger value="sales">Latest Sale</TabsTrigger>
            <TabsTrigger value="pipeline">Pipeline</TabsTrigger>
          </TabsList>
          <TabsContent value="leads">
            {leadCount}
            {leadsBody}
            {viewAllLeads}
          </TabsContent>
          <TabsContent value="sales">
            {salesBody}
            {viewAllSales}
          </TabsContent>
          <TabsContent value="pipeline">{mobilePipeline(() => setOpen(false))}</TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}
