import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Person } from "@/hooks/use-directory";
import { personName } from "@/hooks/use-directory";
import { PersonAvatar } from "./person-avatar";

import { emptyHistoryFilters, type HistoryFilters } from "@/lib/activity-history";

export function HistoryPanel({
  title,
  close,
  returnFocus,
  children,
}: {
  title: string;
  close: () => void;
  returnFocus?: (() => void) | undefined;
  children: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="flex h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] min-w-0 max-w-2xl flex-col gap-3 overflow-hidden p-4 sm:h-[82dvh] sm:p-5"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          titleRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(event) => {
          if (returnFocus) {
            event.preventDefault();
            returnFocus();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {title}
          </DialogTitle>
          <DialogDescription>Customer activity · Asia/Dhaka · Newest first</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-1">
          {children}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function HistoryFilterFields({
  filters,
  onChange,
  people,
}: {
  filters: HistoryFilters;
  onChange: (filters: HistoryFilters) => void;
  people: Map<string, Person>;
}) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3 text-sm min-[420px]:grid-cols-2 sm:grid-cols-3">
      <label className="grid min-w-0 gap-1">
        <span className="text-muted-foreground">From date</span>
        <Input
          className="min-w-0 max-w-full"
          type="date"
          value={filters.from}
          max={filters.to || undefined}
          onChange={(e) => onChange({ ...filters, from: e.target.value })}
        />
      </label>
      <label className="grid min-w-0 gap-1">
        <span className="text-muted-foreground">To date</span>
        <Input
          className="min-w-0 max-w-full"
          type="date"
          value={filters.to}
          min={filters.from || undefined}
          onChange={(e) => onChange({ ...filters, to: e.target.value })}
        />
      </label>
      <label className="col-span-full grid min-w-0 gap-1 sm:col-span-1">
        <span className="text-muted-foreground">Employee</span>
        <select
          aria-label="Employee"
          className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
          value={filters.employee}
          onChange={(e) => onChange({ ...filters, employee: e.target.value })}
        >
          <option value="">All accessible employees</option>
          {[...people.values()]
            .sort((a, b) => personName(a).localeCompare(personName(b)))
            .map((person) => (
              <option value={person.id} key={person.id}>
                {personName(person)}
              </option>
            ))}
        </select>
      </label>
      {(filters.from || filters.to || filters.employee) && (
        <Button
          size="sm"
          variant="ghost"
          className="col-span-full justify-self-end"
          onClick={() => onChange(emptyHistoryFilters)}
        >
          Clear filters
        </Button>
      )}
    </div>
  );
}

export function HistoryPerson({ person }: { person: Person | undefined }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <PersonAvatar person={person} className="size-8" />
      <span className="min-w-0 break-words [overflow-wrap:anywhere]">
        {person ? personName(person) : "Employee unavailable"}
      </span>
    </div>
  );
}

export function HistoryField({ label, children }: { label: string; children: ReactNode }) {
  if (children == null || children === "") return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export function HistoryPagination({
  page,
  count,
  size,
  setPage,
}: {
  page: number;
  count: number;
  size: number;
  setPage: (page: number) => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>
        {count
          ? `${page * size + 1}–${Math.min((page + 1) * size, count)} of ${count}`
          : "0 records"}
      </span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={(page + 1) * size >= count}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}
