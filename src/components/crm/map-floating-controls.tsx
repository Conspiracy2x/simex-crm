import { useState, type ReactNode } from "react";
import { Check, Ellipsis, Search, X } from "lucide-react";
import { categoryIcon, type CompanyCategory } from "@/lib/company-categories";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

export type CategoryMatch = {
  id: string;
  name: string;
  icon?: CompanyCategory["icon"];
  count: number;
};

export function MapCategoryRail({
  categories,
  selected,
  onToggle,
}: {
  categories: CategoryMatch[];
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  if (!categories.length) return null;
  const visible = categories.slice(0, 6);
  return (
    <div role="group" aria-label="Company category filters" className="flex flex-col gap-1.5">
      {visible.map((category, index) => {
        const Icon = categoryIcon(category.icon);
        return (
          <div
            key={category.id}
            className={cn(
              index >= 2 && "hidden [@media(min-height:700px)]:block",
              index >= 3 && "[@media(min-height:700px)]:hidden lg:[@media(min-height:780px)]:block",
            )}
          >
            <MapButton
              label={category.name}
              icon={<Icon />}
              detail={`${category.count} matching leads`}
              active={selected.includes(category.id)}
              onClick={() => onToggle(category.id)}
            />
          </div>
        );
      })}
      {categories.length > 2 && (
        <div
          className={cn(
            categories.length <= 3 && "[@media(min-height:700px)]:hidden",
            categories.length <= 6 && "lg:[@media(min-height:780px)]:hidden",
          )}
        >
          <MapMenu
            label="More company categories"
            icon={<Ellipsis />}
            side="right"
            active={selected.length > 0}
          >
            {categories.length > 6 && (
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Search categories"
                placeholder="Search categories"
                className="mb-2"
              />
            )}
            <div className="space-y-1">
              {categories
                .filter((c) => c.name.toLowerCase().includes(search.toLowerCase()))
                .map((category) => {
                  const Icon = categoryIcon(category.icon);
                  const on = selected.includes(category.id);
                  return (
                    <Button
                      key={category.id}
                      variant="ghost"
                      onClick={() => onToggle(category.id)}
                      aria-pressed={on}
                      className={cn(
                        "h-auto min-h-9 w-full justify-start gap-2 whitespace-normal px-2 text-left",
                        on && "bg-accent text-primary",
                      )}
                    >
                      <Icon className="shrink-0" />
                      <span className="min-w-0 flex-1 wrap-anywhere">{category.name}</span>
                      <span className="text-xs tabular-nums">{category.count}</span>
                      {on && <Check />}
                    </Button>
                  );
                })}
              {!categories.some((c) => c.name.toLowerCase().includes(search.toLowerCase())) && (
                <p className="text-sm text-muted-foreground">No categories match.</p>
              )}
            </div>
          </MapMenu>
        </div>
      )}
    </div>
  );
}

export type MapOption = { id: string; name: string };
export function MapOptionPicker({
  items,
  selected,
  onSelect,
  label,
}: {
  items: MapOption[];
  selected?: string | undefined;
  onSelect: (id?: string) => void;
  label: string;
}) {
  const [search, setSearch] = useState("");
  const matches = items.filter((item) =>
    item.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div className="space-y-1">
      {items.length > 5 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-3 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={`Search ${label}`}
            placeholder={`Search ${label}`}
            className="pl-8"
          />
        </div>
      )}
      {selected && (
        <Button variant="ghost" size="sm" onClick={() => onSelect()}>
          <X /> Clear selection
        </Button>
      )}
      {matches.map((item) => (
        <Button
          key={item.id}
          variant="ghost"
          aria-pressed={item.id === selected}
          className={cn(
            "min-h-9 h-auto w-full justify-between whitespace-normal px-2 text-left",
            item.id === selected && "bg-accent text-primary",
          )}
          onClick={() => onSelect(item.id === selected ? undefined : item.id)}
        >
          <span className="min-w-0 wrap-anywhere">{item.name}</span>
          {item.id === selected && <Check />}
        </Button>
      ))}
      {!matches.length && (
        <p className="px-2 py-1 text-sm text-muted-foreground">No {label} available.</p>
      )}
    </div>
  );
}
