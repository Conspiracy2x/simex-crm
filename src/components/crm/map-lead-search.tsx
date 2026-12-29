import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CustomerLogo } from "./customer-logo";
import { useCustomerLogos } from "@/lib/customer-logos";
import { findMapLeadMatches, normalizeLeadSearch } from "@/lib/map-lead-search";
import { leadCode } from "@/lib/crm";
import { cn } from "@/lib/utils";
import type { MapLeadRow } from "@/hooks/use-leads";

function Highlight({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(query);
  if (at < 0 || !query) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-primary/15 text-inherit">
        {text.slice(at, at + query.length)}
      </mark>
      {text.slice(at + query.length)}
    </>
  );
}

export function MapLeadSearch({
  value,
  onChange,
  onSelect,
  leads,
  categories,
  locations,
  isPending,
  isError,
  onRetry,
}: {
  value: string;
  leads: readonly MapLeadRow[] | undefined;
  categories: ReadonlyMap<string, { name: string }>;
  locations: ReadonlyMap<string, { name: string }>;
  isPending: boolean;
  isError: boolean;
  onChange: (value: string) => void;
  onSelect: (id: string) => void;
  onRetry: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(-1);
  const normalized = normalizeLeadSearch(value);
  const [settled, setSettled] = useState("");
  const shown = open && !!normalized;
  const waiting = settled !== normalized || isPending;
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setSettled(normalized), 240);
    return () => window.clearTimeout(timer);
  }, [shown, normalized]);
  const results = useMemo(
    () =>
      shown && !waiting && !isError ? findMapLeadMatches(leads ?? [], categories, settled) : [],
    [shown, waiting, isError, leads, categories, settled],
  );
  const logos = useCustomerLogos(results.map(({ id }) => id));
  const active = results[index];
  useEffect(() => {
    if (!shown) return;
    function close(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [shown]);
  useEffect(() => {
    if (shown && active)
      document.getElementById(`${id}-${active.id}`)?.scrollIntoView({ block: "nearest" });
  }, [shown, active, id]);

  useEffect(() => {
    const element = root.current;
    const viewport = window.visualViewport;
    if (!shown || !element || !viewport) return;
    // The software keyboard can reduce the visible viewport without changing the CSS viewport.
    function fitResults() {
      if (!element || !viewport) return;
      const available =
        viewport.offsetTop + viewport.height - element.getBoundingClientRect().bottom;
      element.style.setProperty(
        "--map-search-space",
        `${Math.max(0, Math.floor(available - 8))}px`,
      );
    }
    fitResults();
    viewport.addEventListener("resize", fitResults);
    viewport.addEventListener("scroll", fitResults);
    return () => {
      viewport.removeEventListener("resize", fitResults);
      viewport.removeEventListener("scroll", fitResults);
      element.style.removeProperty("--map-search-space");
    };
  }, [shown]);

  function select(lead: MapLeadRow) {
    setOpen(false);
    setIndex(-1);
    input.current?.blur();
    onSelect(lead.id);
  }

  return (
    <div
      ref={root}
      className="map-lead-search relative min-w-0 flex-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <Search
        aria-hidden="true"
        className="map-search-icon pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"
      />
      <Input
        ref={input}
        className="h-10 bg-card pl-9 pr-9 shadow-sm"
        placeholder="Search leads"
        aria-label="Search leads"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        aria-activedescendant={shown && active ? `${id}-${active.id}` : undefined}
        value={value}
        maxLength={128}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setIndex(-1);
          setOpen(true);
          onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && shown) {
            event.stopPropagation();
            setOpen(false);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!normalized) return;
            event.preventDefault();
            setOpen(true);
            setIndex((current) =>
              event.key === "ArrowDown"
                ? (current + 1) % Math.max(1, results.length)
                : current <= 0
                  ? results.length - 1
                  : current - 1,
            );
          } else if (event.key === "Enter" && shown && active) {
            event.preventDefault();
            select(active);
          }
        }}
      />
      {!!value && (
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Clear lead search"
          className="map-search-clear absolute right-1 top-1 size-8"
          onClick={() => {
            onChange("");
            setSettled("");
            setIndex(-1);
            input.current?.focus();
          }}
        >
          <X />
        </Button>
      )}
      {shown && (
        <div className="map-search-results absolute inset-x-0 top-full z-10 mt-1 max-h-[min(50dvh,22rem)] overflow-auto overscroll-contain rounded-lg border bg-card shadow-lg">
          {isError ? (
            <div role="status" className="p-2 text-sm">
              <Button variant="ghost" onClick={onRetry}>
                Search unavailable. Retry
              </Button>
            </div>
          ) : waiting ? (
            <p role="status" className="p-3 text-sm text-muted-foreground">
              Searching leads…
            </p>
          ) : results.length === 0 ? (
            <p role="status" className="p-3 text-sm text-muted-foreground">
              No matching leads.
            </p>
          ) : null}
          <ul id={id} role="listbox" aria-label="Matching leads" aria-busy={waiting}>
            {results.map((lead, position) => {
              const company = lead.company_name?.trim() || lead.name;
              const category = lead.company_category_id
                ? categories.get(lead.company_category_id)?.name
                : "Uncategorized";
              return (
                <li
                  key={lead.id}
                  id={`${id}-${lead.id}`}
                  role="option"
                  aria-selected={position === index}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(lead)}
                  className={cn(
                    "flex cursor-pointer items-start gap-2 px-2.5 py-2 hover:bg-accent",
                    position === index && "bg-accent",
                  )}
                >
                  <CustomerLogo name={company} path={logos.data?.[lead.id] ?? null} />
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-sm">
                      <Highlight text={company} query={settled} />
                    </strong>
                    {company !== lead.name && (
                      <span className="block truncate text-xs text-muted-foreground">
                        <Highlight text={lead.name} query={settled} />
                      </span>
                    )}
                    <span className="block truncate text-xs text-muted-foreground">
                      <Highlight
                        text={[
                          leadCode(lead.lead_number),
                          category,
                          lead.source,
                          lead.address?.trim() || locations.get(lead.id)?.name,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        query={settled}
                      />
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
