import {
  CalendarClock,
  ChartNoAxesCombined,
  Flag,
  ListFilter,
  UserRoundX,
  Wallet,
} from "lucide-react";
import {
  FOLLOW_UP_WINDOWS,
  PROGRESS_RANGES,
  toggleChoice,
  type MapLeadFilters,
} from "@/lib/map-lead-filters";
import { LEAD_STATUSES } from "@/lib/crm";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = { filters: MapLeadFilters; update: (patch: Partial<MapLeadFilters>) => void };

export function BusinessSwitches({ filters, update }: Props) {
  const items = [
    {
      label: "Unassigned leads",
      Icon: UserRoundX,
      active: filters.unassigned,
      toggle: () =>
        update({
          unassigned: !filters.unassigned,
          ...(filters.unassigned ? {} : { ownerId: undefined, teamId: undefined }),
        }),
    },
    {
      label: "High priority",
      Icon: Flag,
      active: filters.priorities?.includes("high"),
      toggle: () => update({ priorities: toggleChoice(filters.priorities, "high") }),
    },
    {
      label: "Added in the last 7 days",
      Icon: CalendarClock,
      active: filters.recent,
      toggle: () => update({ recent: !filters.recent }),
    },
  ];
  return (
    <div className="grid gap-1">
      {items.map(({ label, Icon, active, toggle }) => (
        <Button
          key={label}
          variant="ghost"
          size="sm"
          aria-pressed={!!active}
          onClick={toggle}
          className={cn(
            "h-auto min-h-9 justify-start whitespace-normal px-2 text-left",
            active && "bg-accent text-primary",
          )}
        >
          <Icon />
          {label}
        </Button>
      ))}
    </div>
  );
}

export function BusinessRanges({
  filters,
  update,
  includeStatuses,
}: Props & { includeStatuses?: boolean }) {
  return (
    <div className="space-y-3">
      <Choices
        label="Lead progress"
        icon={<ChartNoAxesCombined />}
        values={PROGRESS_RANGES}
        selected={filters.progress}
        onToggle={(item) => update({ progress: toggleChoice(filters.progress, item) })}
        display={(item) => `${item}%`}
      />
      <Choices
        label="Follow-ups"
        icon={<CalendarClock />}
        values={FOLLOW_UP_WINDOWS}
        selected={filters.followUps}
        onToggle={(item) => update({ followUps: toggleChoice(filters.followUps, item) })}
      />
      <fieldset>
        <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
          <Wallet className="size-3.5" /> Project value (৳)
        </legend>
        <div className="grid grid-cols-2 gap-2">
          <Input
            aria-label="Minimum project value"
            placeholder="Minimum"
            type="number"
            min="0"
            value={filters.minValue ?? ""}
            onChange={(e) => update({ minValue: e.target.value })}
          />
          <Input
            aria-label="Maximum project value"
            placeholder="Maximum"
            type="number"
            min="0"
            value={filters.maxValue ?? ""}
            onChange={(e) => update({ maxValue: e.target.value })}
          />
        </div>
        {!!filters.minValue &&
          !!filters.maxValue &&
          Number(filters.minValue) > Number(filters.maxValue) && (
            <p className="mt-1.5 text-xs text-destructive">Minimum exceeds maximum.</p>
          )}
      </fieldset>
      {includeStatuses && (
        <Choices
          label="Lead status"
          icon={<ListFilter />}
          values={LEAD_STATUSES.map((s) => s.value)}
          selected={filters.statuses}
          onToggle={(item) => update({ statuses: toggleChoice(filters.statuses, item) })}
          display={(item) => LEAD_STATUSES.find((s) => s.value === item)?.label ?? item}
        />
      )}
    </div>
  );
}

function Choices<T extends string>({
  label,
  icon,
  values,
  selected,
  onToggle,
  display = (item) => item,
}: {
  label: string;
  icon: React.ReactNode;
  values: readonly T[];
  selected?: T[] | undefined;
  onToggle: (item: T) => void;
  display?: (item: T) => string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 flex items-center gap-1.5 text-xs font-medium [&>svg]:size-3.5">
        {icon}
        {label}
      </legend>
      <div className="flex flex-wrap gap-1">
        {values.map((item) => (
          <Button
            key={item}
            size="sm"
            variant={selected?.includes(item) ? "default" : "outline"}
            aria-pressed={!!selected?.includes(item)}
            className="h-8 px-2 text-xs"
            onClick={() => onToggle(item)}
          >
            {display(item)}
          </Button>
        ))}
      </div>
    </fieldset>
  );
}
