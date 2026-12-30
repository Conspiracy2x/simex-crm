import { useState } from "react";
import { ChevronDown, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { useWorkflowOptions } from "@/hooks/use-workflow-options";
import { useMe } from "@/hooks/use-me";
import { frequentVisitPurposes, groupVisitPurposes } from "@/lib/visit-purposes";

export function VisitPurposeSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const options = useWorkflowOptions();
  const me = useMe();
  // Only option IDs and selection counts are stored; never customer names or custom descriptions.
  const usageKey = `simex.crm.visit-purpose-usage:${me.profile.organization_id}:${me.id}`;
  function readUsage(): Record<string, number> {
    try {
      const data: unknown = JSON.parse(localStorage.getItem(usageKey) ?? "{}");
      if (data && typeof data === "object" && !Array.isArray(data)) {
        return Object.fromEntries(
          Object.entries(data).filter(
            ([, count]) => typeof count === "number" && Number.isFinite(count) && count >= 0,
          ),
        );
      }
    } catch {
      /* Storage is optional. */
    }
    return {};
  }
  const [usage, setUsage] = useState(readUsage);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const groups = groupVisitPurposes(options.data);
  const choose = (label: string) => {
    const option = options.data?.find(
      (row) =>
        row.kind === "visit_purpose" &&
        row.active &&
        row.label === label &&
        row.label.toLowerCase() !== "other",
    );
    if (option && label !== value) {
      const next = { ...readUsage(), ...usage };
      next[option.id] = (next[option.id] ?? 0) + 1;
      setUsage(next);
      try {
        localStorage.setItem(usageKey, JSON.stringify(next));
      } catch {
        /* Optional preference. */
      }
    }
    onChange(label);
    setOpen(false);
    setSearch("");
  };
  const saved = value && !groups.some((group) => group.labels.includes(value));
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <span className="text-sm font-medium">Purpose of visit</span>
      <div className="flex flex-wrap gap-1">
        {frequentVisitPurposes(options.data, usage).map((label) => (
          <Button
            key={label}
            type="button"
            size="sm"
            variant={value === label ? "default" : "outline"}
            className="h-auto min-h-8 max-w-full whitespace-normal break-words text-left"
            onClick={() => choose(label)}
          >
            {label}
          </Button>
        ))}
      </div>
      <input type="hidden" name="purpose" value={value} />
      <Popover
        modal
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setSearch("");
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-label="Purpose of visit"
            aria-expanded={open}
            className="h-auto min-h-11 w-full min-w-0 justify-between font-normal"
          >
            <span className="min-w-0 whitespace-normal break-words text-left">
              {value || "Select a purpose"}
            </span>
            <ChevronDown className="shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          collisionPadding={12}
          className="flex max-h-[var(--radix-popover-content-available-height)] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden p-1"
        >
          <Command className="min-h-0 flex-1">
            <CommandInput
              aria-label="Search visit purposes"
              placeholder="Search purposes…"
              value={search}
              onValueChange={setSearch}
            />
            <CommandList className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">
              <CommandEmpty>
                {options.isPending ? "Loading purposes…" : "No matching purposes"}
              </CommandEmpty>
              {saved && (
                <CommandGroup heading="Current saved purpose">
                  <CommandItem value={value} onSelect={() => choose(value)}>
                    {value}
                    <Check className="ml-auto" />
                  </CommandItem>
                </CommandGroup>
              )}
              {groups.map((group) => (
                <CommandGroup key={group.category} heading={group.category}>
                  {group.labels.map((label) => (
                    <CommandItem
                      key={label}
                      value={label}
                      keywords={[group.category]}
                      onSelect={() => choose(label)}
                      className="min-h-9 break-words"
                    >
                      {label}
                      {label === value && <Check className="ml-auto" />}
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
          {options.isError && (
            <Button type="button" variant="ghost" size="sm" onClick={() => void options.refetch()}>
              Couldn’t load purposes · Retry
            </Button>
          )}
        </PopoverContent>
      </Popover>
      {value.trim().toLowerCase() === "other" && (
        <label className="grid min-w-0 gap-1 text-sm">
          Custom purpose
          <Input
            name="purpose_custom"
            maxLength={120}
            required
            placeholder="Describe the purpose"
          />
        </label>
      )}
    </div>
  );
}
