import type { ReactNode } from "react";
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
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  active?: boolean;
  badge?: number;
  detail?: string | undefined;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          className={cn(MAP_CONTROL, active && MAP_CONTROL_ACTIVE)}
          aria-label={detail ? `${label}, ${detail}` : label}
          aria-pressed={active}
          onClick={onClick}
        >
          {icon}
          {!!badge && (
            <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-primary px-1 text-[10px] leading-4 text-primary-foreground ring-1 ring-card">
              {badge}
            </span>
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">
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
  side?: "left" | "right";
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
        <TooltipContent side="bottom">{label}</TooltipContent>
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
}: {
  label: string;
  items: MapIconOption[];
  selected: readonly string[];
  onToggle: (id: string) => void;
}) {
  if (!items.length) return null;
  return (
    <div
      role="group"
      aria-label={`${label} filters`}
      className="pointer-events-auto inline-flex min-w-0 max-w-full items-center rounded-lg border bg-card/95 shadow-sm"
    >
      <span
        aria-hidden="true"
        className="shrink-0 px-2 text-[11px] font-semibold text-muted-foreground"
      >
        {label}
      </span>
      <ul className="flex min-w-0 items-center gap-1 overflow-x-auto overscroll-x-contain border-l p-1 [scrollbar-width:thin]">
        {items.map(({ id, name, icon, count }) => (
          <li key={id} className="shrink-0">
            <MapButton
              label={name}
              icon={icon}
              detail={`${count} matching ${count === 1 ? "lead" : "leads"}`}
              active={selected.includes(id)}
              onClick={() => onToggle(id)}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
