import { CalendarCheck, Crown, Eye, EyeOff, Flag, Hexagon, ListChecks, Users } from "lucide-react";
import type { MapLayers } from "@/components/map/types";
import type { MapCategory, MapPriorityFilters } from "@/lib/map-layer-rules";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** One size for every floating map control so the toolbar lines up with zoom, locate and friends. */
export const MAP_CONTROL =
  "size-10 shrink-0 rounded-lg border bg-card text-foreground shadow-sm hover:bg-accent [&_svg]:size-[18px]";
export const MAP_CONTROL_ACTIVE =
  "border-primary bg-primary text-primary-foreground hover:bg-primary/90";

export type MapToolbarKey = MapCategory | "high" | "medium";

const CONTROLS = [
  { key: "employees", label: "Employees", icon: Users },
  { key: "managers", label: "Managers", icon: Crown },
  { key: "siteVisits", label: "Site visits", icon: CalendarCheck },
  { key: "territories", label: "Territories", icon: Hexagon },
  { key: "tasks", label: "Tasks", icon: ListChecks },
  { key: "high", label: "High priority", icon: Flag },
  { key: "medium", label: "Medium priority (Normal)", icon: Flag },
] as const satisfies ReadonlyArray<{ key: MapToolbarKey; label: string; icon: unknown }>;

export function MapIconToolbar({
  expanded,
  onExpandedChange,
  layers,
  priorities,
  openCategory,
  priorityPanelOpen,
  onToggle,
}: {
  expanded: boolean;
  onExpandedChange: (value: boolean) => void;
  layers: MapLayers;
  priorities: MapPriorityFilters;
  openCategory: MapCategory | null;
  priorityPanelOpen: boolean;
  onToggle: (key: MapToolbarKey) => void;
}) {
  const isActive = (key: MapToolbarKey) =>
    key === "high" || key === "medium" ? priorities[key] : !!layers[key];
  const ToggleIcon = expanded ? EyeOff : Eye;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className={cn(MAP_CONTROL, expanded && "bg-accent")}
            aria-label={expanded ? "Hide map icons" : "Show map icons"}
            aria-expanded={expanded}
            aria-controls="map-icon-filters"
            onClick={() => onExpandedChange(!expanded)}
          >
            <ToggleIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{expanded ? "Hide map icons" : "Show map icons"}</TooltipContent>
      </Tooltip>
      <div
        id="map-icon-filters"
        role="toolbar"
        aria-label="Map icon filters"
        data-state={expanded ? "open" : "closed"}
        inert={!expanded}
        className={cn(
          // Space is always reserved, so revealing the icons never shifts other controls.
          "grid origin-top-left grid-cols-4 gap-1 rounded-xl border bg-card/95 p-1 shadow-panel backdrop-blur-sm transition-[opacity,transform,visibility] duration-200 ease-out max-sm:basis-full max-sm:w-fit sm:flex",
          expanded
            ? "visible translate-y-0 scale-100 opacity-100"
            : "invisible -translate-y-1 scale-95 opacity-0",
        )}
      >
        {CONTROLS.map(({ key, label, icon: Icon }, i) => {
          const active = isActive(key);
          const selected =
            key === "high" || key === "medium" ? active && priorityPanelOpen : openCategory === key;
          return (
            <Tooltip key={key}>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  style={{ transitionDelay: expanded ? `${i * 25}ms` : "0ms" }}
                  className={cn(
                    "relative size-10 rounded-lg transition-[background-color,color,opacity,transform] duration-200 [&_svg]:size-[18px]",
                    expanded ? "translate-x-0 opacity-100" : "-translate-x-1 opacity-0",
                    active && !selected && "bg-accent text-primary",
                    selected && MAP_CONTROL_ACTIVE,
                  )}
                  aria-label={label}
                  aria-pressed={active}
                  data-selected={selected}
                  aria-expanded={selected}
                  onClick={() => onToggle(key)}
                >
                  <Icon
                    className={cn(
                      !active && key === "high" && "text-destructive",
                      !active && key === "medium" && "text-warning",
                    )}
                  />
                  {active && !selected && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1 size-1 rounded-full bg-primary"
                    />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </>
  );
}
