import { useState } from "react";
import { CalendarCheck, Crown, Flag, Hexagon, Layers, ListChecks, Users } from "lucide-react";
import type { MapLayers } from "@/components/map/types";
import type { MapPriorityFilters } from "@/lib/map-layer-rules";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function MapIconToolbar({
  layers,
  priorities,
  onLayersChange,
  onPrioritiesChange,
}: {
  layers: MapLayers;
  priorities: MapPriorityFilters;
  onLayersChange: (value: MapLayers) => void;
  onPrioritiesChange: (value: MapPriorityFilters) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const controls = [
    { key: "employees", label: "Employees", icon: Users, active: layers.employees },
    { key: "managers", label: "Managers", icon: Crown, active: !!layers.managers },
    { key: "siteVisits", label: "Site visits", icon: CalendarCheck, active: !!layers.siteVisits },
    { key: "territories", label: "Territories", icon: Hexagon, active: layers.territories },
    { key: "tasks", label: "Tasks", icon: ListChecks, active: !!layers.tasks },
    { key: "high", label: "High priority", icon: Flag, active: priorities.high },
    { key: "medium", label: "Medium priority (Normal)", icon: Flag, active: priorities.medium },
  ] as const;
  return (
    <div className="contents lg:flex lg:min-w-0 lg:items-start lg:gap-2">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className="border bg-card shadow-sm"
            aria-label={expanded ? "Hide map icons" : "Show map icons"}
            aria-expanded={expanded}
            aria-controls="map-icon-filters"
            onClick={() => setExpanded((v) => !v)}
          >
            <Layers />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Map icons</TooltipContent>
      </Tooltip>
      {expanded && (
        <div
          id="map-icon-filters"
          role="toolbar"
          aria-label="Map icon filters"
          className="grid basis-full grid-cols-4 gap-1 rounded-md border bg-card p-1 shadow-panel min-[390px]:grid-cols-7 lg:flex lg:basis-auto lg:flex-wrap"
        >
          {controls.map(({ key, label, icon: Icon, active }) => (
            <Tooltip key={key}>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant={active ? "default" : "ghost"}
                  aria-label={label}
                  aria-pressed={active}
                  onClick={() => {
                    if (key === "high" || key === "medium")
                      onPrioritiesChange({ ...priorities, [key]: !priorities[key] });
                    else onLayersChange({ ...layers, [key]: !layers[key] });
                  }}
                >
                  <Icon
                    className={
                      key === "high" ? "text-destructive" : key === "medium" ? "text-warning" : ""
                    }
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{label}</TooltipContent>
            </Tooltip>
          ))}
        </div>
      )}
    </div>
  );
}
