import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export const MAP_CONTROL =
  "relative size-10 shrink-0 rounded-lg border bg-card text-foreground shadow-sm hover:bg-accent [&_svg]:size-[18px]";
export const MAP_CONTROL_ACTIVE =
  "border-primary bg-primary text-primary-foreground hover:bg-primary/90";

export function MapButton({
  label,
  icon,
  onClick,
  active,
  badge,
  detail,
  expanded,
  controls,
  tooltipSide = "bottom",
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  active?: boolean;
  badge?: number;
  detail?: string | undefined;
  expanded?: boolean;
  controls?: string | undefined;
  tooltipSide?: "left" | "right" | "bottom" | "top";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          className={cn(MAP_CONTROL, active && MAP_CONTROL_ACTIVE)}
          aria-label={detail ? `${label}, ${detail}` : label}
          data-map-active={active || undefined}
          aria-pressed={expanded === undefined ? active : undefined}
          aria-expanded={expanded}
          aria-controls={controls}
          onClick={onClick}
        >
          {icon}
          {!!badge && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground ring-1 ring-card"
            >
              {badge}
            </span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>
        {label}
        {detail ? ` · ${detail}` : ""}
      </TooltipContent>
    </Tooltip>
  );
}

export function MapMenu({
  label,
  icon,
  children,
  active,
  side = "left",
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  active?: boolean;
  side?: "left" | "right" | "top";
}) {
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              size="icon"
              variant="secondary"
              aria-label={label}
              data-map-active={active || undefined}
              className={cn(
                MAP_CONTROL,
                active && MAP_CONTROL_ACTIVE,
                "data-[state=open]:ring-2 data-[state=open]:ring-primary/50",
              )}
            >
              {icon}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side={side === "top" ? "top" : "bottom"}>{label}</TooltipContent>
      </Tooltip>
      <PopoverContent
        side={side}
        align="start"
        sideOffset={8}
        collisionPadding={10}
        className="max-h-[min(24rem,var(--radix-popover-content-available-height))] w-[min(18rem,calc(100vw-4.75rem))] overflow-y-auto overscroll-contain rounded-xl p-3"
      >
        <h2 className="mb-2 text-sm font-semibold">{label}</h2>
        {children}
      </PopoverContent>
    </Popover>
  );
}

export type MapIconOption = {
  id: string;
  name: string;
  icon: ReactNode;
  count: number;
};

export function MapIconRail({
  label,
  items,
  selected,
  onToggle,
  tooltipSide,
  wrap = false,
  horizontal = false,
}: {
  label: string;
  items: MapIconOption[];
  selected: readonly string[];
  onToggle: (id: string) => void;
  tooltipSide: "left" | "right" | "top";
  wrap?: boolean;
  horizontal?: boolean;
}) {
  const space = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(1);
  const hasItems = items.length > 0;
  useEffect(() => {
    const element = space.current;
    if (!wrap || !element) return;
    const observer = new ResizeObserver(([size]) => {
      // Each cell is 40px with a 4px gap and the rail has 5px of padding and border on each side.
      setRows(Math.max(1, Math.floor(((size?.contentRect.height ?? 0) - 6) / 44)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [wrap, hasItems]);

  if (!hasItems) return null;
  return (
    <div
      ref={space}
      role="group"
      aria-label={`${label} filters`}
      className={cn("min-h-0", wrap ? "h-full" : "shrink-0")}
    >
      <ul
        className={cn(
          "pointer-events-auto w-max gap-1 rounded-lg border bg-card/95 p-1 shadow-sm",
          wrap
            ? "grid grid-flow-col auto-cols-[40px]"
            : horizontal
              ? "flex items-center"
              : "flex flex-col items-center",
        )}
        style={
          wrap ? { gridTemplateRows: `repeat(${Math.min(rows, items.length)}, 40px)` } : undefined
        }
      >
        {items.map(({ id, name, icon, count }) => (
          <li key={id} className="shrink-0">
            <MapButton
              label={name}
              icon={icon}
              detail={`${count} matching ${count === 1 ? "lead" : "leads"}`}
              active={selected.includes(id)}
              tooltipSide={tooltipSide}
              onClick={() => onToggle(id)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MapFilterGrid({
  label,
  items,
  selected,
  onToggle,
}: {
  label: string;
  items: MapIconOption[];
  selected: readonly string[];
  onToggle: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <section aria-label={label}>
      <h3 className="mb-2 text-sm font-medium">{label}</h3>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(5.25rem,1fr))] gap-1.5">
        {items.map(({ id, name, icon, count }) => {
          const active = selected.includes(id);
          return (
            <Button
              key={id}
              variant="outline"
              title={name}
              aria-pressed={active}
              aria-label={`${name}, ${count} matching ${count === 1 ? "lead" : "leads"}`}
              onClick={() => onToggle(id)}
              className={cn(
                "h-auto min-h-14 min-w-0 flex-col gap-1 whitespace-normal px-1 py-1.5 text-center text-[11px] leading-tight [&_svg]:size-[18px]",
                active && "border-primary/50 bg-primary/10 text-primary hover:bg-primary/15",
              )}
            >
              <span className="grid min-h-6 place-items-center" aria-hidden="true">
                {icon}
              </span>
              <span className="line-clamp-2 w-full [overflow-wrap:anywhere]">{name}</span>
            </Button>
          );
        })}
      </div>
    </section>
  );
}
