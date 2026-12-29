import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandItem,
  CommandEmpty,
} from "@/components/ui/command";
import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { leadsPageQueryOptions } from "@/hooks/use-leads";
import { crmRpc } from "@/lib/customer-workflows";

export function LeadSourceSelect({
  value,
  onChange,
  enabled,
}: {
  value: string;
  onChange: (value: string) => void;
  enabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const options = useWorkflowOptions();
  // Historical labels are only discovered through the viewer's existing lead RLS scope.
  const listing = useQuery({
    ...leadsPageQueryOptions({}, 0, 1, { col: "updated_at", asc: false }),
    enabled,
  });
  const activeLabels = workflowLabels(options.data, "lead_source");
  const labels = [
    ...new Map(
      [
        ...activeLabels,
        ...(listing.data?.sources.map((s) => s.label) ?? []),
        ...(value ? [value] : []),
      ].map((s) => [s.trim().toLowerCase(), s]),
    ).values(),
  ];
  const choose = (label: string) => {
    onChange(label);
    setOpen(false);
    setCreating(false);
    setSearch("");
  };
  async function save(name = search) {
    if (busy || !name.trim() || name.trim().length > 120) return;
    setBusy(true);
    try {
      const label = await crmRpc<string>("crm_create_lead_source", { _label: name });
      await qc.invalidateQueries({ queryKey: ["crm-workflow-options"] });
      choose(label);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add source");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Popover
      modal
      open={open}
      onOpenChange={(v) => {
        if (!busy) {
          setOpen(v);
          if (!v) {
            setCreating(false);
            setSearch("");
          }
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-label="Lead source"
          aria-expanded={open}
          className="h-11 w-full justify-between font-normal"
        >
          <span className="min-w-0 truncate">{value || "Select source"}</span>
          <ChevronDown className="shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden p-1"
      >
        {creating ? (
          <div className="grid gap-2 p-2">
            <Input
              aria-label="New source name"
              maxLength={120}
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setCreating(false)}
              >
                Back
              </Button>
              <Button type="button" disabled={busy || !search.trim()} onClick={() => void save()}>
                {busy ? "Saving…" : "Save source"}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Command className="min-h-0 flex-1">
              <CommandInput
                placeholder="Search sources…"
                value={search}
                onValueChange={setSearch}
              />
              <CommandList
                aria-busy={busy}
                className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain"
              >
                <CommandEmpty>No matching sources</CommandEmpty>
                <CommandItem value="No source" onSelect={() => choose("")}>
                  No source
                </CommandItem>
                {labels.map((label) => (
                  <CommandItem
                    key={label}
                    value={label}
                    disabled={
                      busy ||
                      (label !== value &&
                        !activeLabels.includes(label) &&
                        label.trim().length > 120)
                    }
                    onSelect={() =>
                      label === value || activeLabels.includes(label)
                        ? choose(label)
                        : void save(label)
                    }
                  >
                    {label}
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
            <Button
              type="button"
              variant="ghost"
              className="w-full shrink-0 justify-start"
              onClick={() => setCreating(true)}
            >
              <Plus /> Add Custom Source
            </Button>
            {options.isError && (
              <p className="p-2 text-xs text-destructive">
                Saved options unavailable. Retry by reopening.
              </p>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
