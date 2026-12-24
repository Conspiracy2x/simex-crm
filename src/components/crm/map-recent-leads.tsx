import { useMemo, useState } from "react";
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
import type { MapLeadRow } from "@/hooks/use-leads";
import { useCustomerLogos } from "@/lib/customer-logos";
import { formatDistanceToNowStrict } from "date-fns";
import { dhakaTime } from "@/lib/customer-workflows";
import { CustomerLogo } from "./customer-logo";
import { MAP_CONTROL } from "./map-floating-controls";
import { recentCreatedLeads } from "@/lib/map-lead-search";

export function MapRecentLeads({
  leads,
  creator,
  onSelect,
  loading,
  error,
  retry,
}: {
  leads: readonly MapLeadRow[] | undefined;
  creator: string;
  onSelect: (id: string) => void;
  loading: boolean;
  error: boolean;
  retry: () => void;
}) {
  const [open, setOpen] = useState(false);
  const recent = useMemo(() => recentCreatedLeads(leads ?? [], creator), [leads, creator]);
  const logos = useCustomerLogos(recent.map((lead) => lead.id));
  const viewAll = (
    <Button asChild variant="link" size="sm" className="h-8 shrink-0 px-1 text-xs font-medium">
      <Link to="/leads" search={{ created: "mine" }}>
        View All
      </Link>
    </Button>
  );
  const body = error ? (
    <Button size="sm" variant="ghost" onClick={retry}>
      Couldn’t load leads · Retry
    </Button>
  ) : loading ? (
    <p role="status" className="px-2 py-1 text-xs text-muted-foreground">
      Loading recent leads…
    </p>
  ) : !recent.length ? (
    <p className="px-2 pb-2 text-xs text-muted-foreground">No leads you created are available.</p>
  ) : (
    <ul>
      {recent.map((lead) => {
        const title = lead.company_name?.trim() || lead.name;
        return (
          <li className="border-t first:border-t-0" key={lead.id}>
            <button
              type="button"
              className="flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
                  <span className="block truncate text-[11px] leading-tight text-muted-foreground">
                    {lead.name}
                  </span>
                )}
              </span>
              <time
                dateTime={lead.created_at}
                className="max-w-[5rem] shrink-0 truncate text-[10px] text-muted-foreground"
                title={dhakaTime(lead.created_at, true)}
              >
                {formatDistanceToNowStrict(new Date(lead.created_at), { addSuffix: true })}
              </time>
            </button>
          </li>
        );
      })}
    </ul>
  );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <section
        aria-label="Recently Added Leads"
        className="map-dashboard-surface pointer-events-auto hidden px-2 py-1 map-wide:block"
      >
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="text-sm font-medium">Recently Added Leads</h2>
          {viewAll}
        </div>
        {body}
      </section>
      <SheetTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          aria-label="Recently Added Leads"
          className={`${MAP_CONTROL} pointer-events-auto justify-self-end map-wide:hidden`}
        >
          <History aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] rounded-t-xl pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <SheetTitle>Recently Added Leads</SheetTitle>
        <SheetDescription>Leads you created, newest first.</SheetDescription>
        <div className="my-2">{body}</div>
        {viewAll}
      </SheetContent>
    </Sheet>
  );
}
