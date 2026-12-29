import { useId, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChevronDown, X } from "lucide-react";
import { LEAD_STATUSES, PRIORITIES, type LeadPriority, type LeadStatus } from "@/lib/crm";
import { useTeams, usePeople, personName } from "@/hooks/use-directory";
import type { LeadFilters } from "@/hooks/use-leads";
import type { Territory } from "@/hooks/use-leads";
import { useCompanyCategories } from "@/hooks/use-company-categories";
import { NONE } from "./common";

export function countActiveFilters(f: LeadFilters) {
  return [
    f.q,
    f.company,
    f.phone,
    f.statuses?.length,
    f.priorities?.length,
    f.teamId,
    f.ownerId,
    f.territoryId,
    f.createdFrom,
    f.createdTo,
    f.unassigned,
    f.assigned,
    f.due,
    f.categoryId,
    f.managerId,
    f.source,
    f.relationship,
    f.visit,
    f.projects,
    f.mapped,
    f.followUpFrom,
    f.followUpTo,
  ].filter(Boolean).length;
}

export function MultiPick<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string; color?: string }[];
  value: T[];
  onChange: (v: T[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className="w-full justify-between font-normal">
          <span className="truncate">
            {value.length ? `${label}: ${value.length}` : `Any ${label.toLowerCase()}`}
          </span>
          <ChevronDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(16rem,calc(100vw-2rem))] overflow-y-auto p-2"
        align="start"
      >
        {options.map((o) => (
          <label
            key={o.value}
            className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent"
          >
            <Checkbox
              checked={value.includes(o.value)}
              onCheckedChange={(c) =>
                onChange(c ? [...value, o.value] : value.filter((v) => v !== o.value))
              }
            />
            {o.color && <span className="size-2 rounded-full" style={{ background: o.color }} />}
            {o.label}
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function LeadFilterFields({
  value,
  onChange,
  territories,
  showSearch = true,
  showClear = true,
  assignmentFilters,
  extended = false,
  sources = [],
}: {
  value: LeadFilters;
  onChange: (f: LeadFilters) => void;
  territories: Territory[];
  showSearch?: boolean;
  showClear?: boolean;
  assignmentFilters?: ReactNode;
  extended?: boolean;
  sources?: { label: string; count: number }[];
}) {
  const dateId = useId();
  const categories = useCompanyCategories();
  const { data: teams = [] } = useTeams();
  const { data: people = [] } = usePeople();
  const set = (patch: Partial<LeadFilters>) => onChange({ ...value, ...patch });
  const owners = people.filter(
    (p) => p.status === "active" || p.status === "suspended" || p.status === "deactivated",
  );
  return (
    <div className="space-y-3.5">
      {showSearch && (
        <div className="space-y-1.5">
          <Label className="text-xs">Search</Label>
          <Input
            value={value.q ?? ""}
            onChange={(e) => set({ q: e.target.value })}
            placeholder="Name, company, phone, address"
          />
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Company</Label>
          <Input value={value.company ?? ""} onChange={(e) => set({ company: e.target.value })} />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Phone</Label>
          <Input value={value.phone ?? ""} onChange={(e) => set({ phone: e.target.value })} />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Status</Label>
        <MultiPick
          label="Status"
          options={LEAD_STATUSES.map((s) => ({ value: s.value, label: s.label, color: s.color }))}
          value={value.statuses ?? []}
          onChange={(v) => set({ statuses: v as LeadStatus[] })}
        />
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs">Priority</Label>
        <MultiPick
          label="Priority"
          options={PRIORITIES.map((p) => ({ value: p.value, label: p.label }))}
          value={value.priorities ?? []}
          onChange={(v) => set({ priorities: v as LeadPriority[] })}
        />
      </div>
      {assignmentFilters ?? (
        <>
          <div className="space-y-1.5">
            <Label className="text-xs">Team</Label>
            <Select
              value={value.teamId ?? NONE}
              onValueChange={(v) => set({ teamId: v === NONE ? undefined : v })}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Any team</SelectItem>
                {teams.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Assigned employee</Label>
            <Select
              value={value.ownerId ?? NONE}
              onValueChange={(v) => set({ ownerId: v === NONE ? undefined : v })}
              disabled={!!value.unassigned}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Anyone</SelectItem>
                {owners
                  .map((person) => ({ id: person.id, name: personName(person) }))
                  .map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
        </>
      )}
      <div className="space-y-1.5">
        <Label className="text-xs">Territory</Label>
        <Select
          value={value.territoryId ?? NONE}
          onValueChange={(v) => set({ territoryId: v === NONE ? undefined : v })}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NONE}>Any territory</SelectItem>
            {territories.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {extended && (
        <>
          {(
            [
              [
                "categoryId",
                "Company category",
                (categories.data ?? []).map((c) => [c.id, c.name]),
              ],
              [
                "managerId",
                "Assigned manager",
                people.filter((p) => p.role === "manager").map((p) => [p.id, personName(p)]),
              ],
              ["source", "Lead source", sources.map((s) => [s.label, `${s.label} (${s.count})`])],
              [
                "relationship",
                "Customer relationship",
                [
                  ["prospect", "Prospect"],
                  ["customer", "Existing customer"],
                ],
              ],
              [
                "visit",
                "Last visit",
                [
                  ["recent", "Last 7 days"],
                  ["never", "No visible confirmed visit"],
                ],
              ],
              [
                "projects",
                "Active projects",
                [
                  ["yes", "Has active projects"],
                  ["no", "No active projects"],
                ],
              ],
              [
                "mapped",
                "Map location",
                [
                  ["yes", "Mapped"],
                  ["no", "Unmapped"],
                ],
              ],
            ] as [keyof LeadFilters, string, string[][]][]
          ).map(([key, label, options]) => (
            <div key={key} className="space-y-1.5">
              <Label className="text-xs">{label}</Label>
              <Select
                value={String(value[key] ?? NONE)}
                onValueChange={(v) => set({ [key]: v === NONE ? undefined : v })}
              >
                <SelectTrigger aria-label={label} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Any</SelectItem>
                  {options.map(([id, name]) => (
                    <SelectItem key={id} value={id!}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
          <div className="grid gap-2">
            <Label htmlFor={dateId + "-follow-from"}>Follow-up from</Label>
            <Input
              id={dateId + "-follow-from"}
              type="date"
              value={value.followUpFrom ?? ""}
              onChange={(e) => set({ followUpFrom: e.target.value || undefined })}
            />
            <Label htmlFor={dateId + "-follow-to"}>Follow-up to</Label>
            <Input
              id={dateId + "-follow-to"}
              type="date"
              value={value.followUpTo ?? ""}
              onChange={(e) => set({ followUpTo: e.target.value || undefined })}
            />
          </div>
        </>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-3">
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${dateId}-from`} className="text-xs">
            Created from
          </Label>
          <Input
            id={`${dateId}-from`}
            className="crm-date-filter h-11 min-w-0 max-w-full"
            type="date"
            value={value.createdFrom ?? ""}
            onChange={(e) => set({ createdFrom: e.target.value || undefined })}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor={`${dateId}-to`} className="text-xs">
            Created to
          </Label>
          <Input
            id={`${dateId}-to`}
            className="crm-date-filter h-11 min-w-0 max-w-full"
            type="date"
            value={value.createdTo ?? ""}
            onChange={(e) => set({ createdTo: e.target.value || undefined })}
          />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={!!value.unassigned}
          onCheckedChange={(c) =>
            set({
              unassigned: c === true || undefined,
              ...(c ? { ownerId: undefined, assigned: undefined } : {}),
            })
          }
        />
        Unassigned leads only
      </label>
      {showClear && countActiveFilters(value) > 0 && (
        <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange({})}>
          <X /> Clear filters
        </Button>
      )}
    </div>
  );
}
