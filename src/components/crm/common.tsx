import { PersonIdentity } from "./person-avatar";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { statusMeta, PRIORITIES, type LeadPriority, type LeadStatus } from "@/lib/crm";
import { Loader2, Inbox, AlertTriangle, Flag } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { personName, type Person } from "@/hooks/use-directory";
import { formatDistanceToNow, format } from "date-fns";

export function StatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  const m = statusMeta(status);
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border bg-card px-2 py-0.5 text-xs font-medium",
        className,
      )}
    >
      <span className="size-2 rounded-full" style={{ background: m.color }} />
      {m.label}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: LeadPriority }) {
  const p = PRIORITIES.find((x) => x.value === priority);
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs font-medium", p?.cls)}>
      <Flag className="size-3" /> {p?.label}
    </span>
  );
}

export function RoleBadge({ role }: { role: string | null | undefined }) {
  if (!role) return <Badge variant="outline">No role</Badge>;
  return (
    <Badge
      variant={role === "developer" || role === "admin" ? "default" : "secondary"}
      className="capitalize"
    >
      {role}
    </Badge>
  );
}

export function Loading({ label = "Loading���", className }: { label?: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground",
        className,
      )}
    >
      <Loader2 className="size-4 animate-spin" /> {label}
    </div>
  );
}

export function Empty({
  title,
  description,
  action,
  icon: Icon = Inbox,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-10 text-center">
      <Icon className="size-6 text-muted-foreground" />
      <p className="text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ error }: { error: unknown }) {
  const msg =
    error && typeof error === "object" && "message" in error
      ? String((error as { message: unknown }).message)
      : "Could not load data";
  return (
    <div className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
      <AlertTriangle className="size-4" /> {msg}
    </div>
  );
}

export const NONE = "__none__";

export function PersonSelect({
  people,
  value,
  onChange,
  placeholder = "Select a person",
  allowNone,
  noneLabel = "Nobody",
  id,
}: {
  people: Person[];
  value: string | null;
  onChange: (v: string | null) => void;
  placeholder?: string;
  allowNone?: boolean;
  noneLabel?: string;
  id?: string;
}) {
  return (
    <Select
      value={value ?? (allowNone ? NONE : "")}
      onValueChange={(v) => onChange(v === NONE ? null : v)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {allowNone && <SelectItem value={NONE}>{noneLabel}</SelectItem>}
        {people.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            <PersonIdentity person={p} />{" "}
            {p.role && <span className="text-muted-foreground capitalize">· {p.role}</span>}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function TimeAgo({ date }: { date: string | null | undefined }) {
  if (!date) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={format(new Date(date), "PPpp")}>
      {formatDistanceToNow(new Date(date), { addSuffix: true })}
    </span>
  );
}

export function fmtDate(d: string | null | undefined, withTime = false) {
  if (!d) return "—";
  return format(new Date(d), withTime ? "d MMM yyyy, HH:mm" : "d MMM yyyy");
}

/** Convert an ISO string to the value format of <input type="datetime-local"> in local time */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromLocalInput(v: string) {
  return v ? new Date(v).toISOString() : null;
}

export function Section({
  title,
  children,
  actions,
}: {
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
        <h3 className="min-w-0 break-words text-xs font-semibold uppercase text-muted-foreground">
          {title}
        </h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] items-start gap-3 border-b border-border/50 py-2.5 text-sm last:border-0 sm:grid-cols-[120px_minmax(0,1fr)]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}
