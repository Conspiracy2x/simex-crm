import type { Database } from "@/integrations/supabase/types";

type E = Database["public"]["Enums"];
export type LeadStatus = E["lead_status"];
export type LeadPriority = E["lead_priority"];
export type AppRole = E["app_role"];
export type AccountStatus = E["account_status"];
export type LostReason = E["lost_reason"];
export type TransferReason = E["transfer_reason"];
export type CollaboratorRole = E["collaborator_role"];
export type ActivityType = E["activity_type"];
export type TaskStatus = E["task_status"];
export type Tables<T extends keyof Database["public"]["Tables"]> =
  Database["public"]["Tables"][T]["Row"];

export const LEAD_STATUSES: { value: LeadStatus; label: string; color: string; cls: string }[] = [
  { value: "new", label: "New", color: "var(--st-new)", cls: "bg-st-new" },
  { value: "contacted", label: "Contacted", color: "var(--st-contacted)", cls: "bg-st-contacted" },
  { value: "qualified", label: "Qualified", color: "var(--st-qualified)", cls: "bg-st-qualified" },
  {
    value: "site_visit_scheduled",
    label: "Site Visit Scheduled",
    color: "var(--st-visit)",
    cls: "bg-st-visit",
  },
  {
    value: "site_visit_completed",
    label: "Site Visit Completed",
    color: "var(--st-visited)",
    cls: "bg-st-visited",
  },
  {
    value: "proposal_sent",
    label: "Proposal / Quotation Sent",
    color: "var(--st-proposal)",
    cls: "bg-st-proposal",
  },
  {
    value: "negotiation",
    label: "Negotiation",
    color: "var(--st-negotiation)",
    cls: "bg-st-negotiation",
  },
  { value: "on_hold", label: "On Hold", color: "var(--st-hold)", cls: "bg-st-hold" },
  { value: "won", label: "Won", color: "var(--st-won)", cls: "bg-st-won" },
  { value: "lost", label: "Lost", color: "var(--st-lost)", cls: "bg-st-lost" },
];
export const statusMeta = (s: LeadStatus) =>
  LEAD_STATUSES.find((x) => x.value === s) ?? LEAD_STATUSES[0]!;

export const PRIORITIES: { value: LeadPriority; label: string; cls: string }[] = [
  { value: "low", label: "Low", cls: "text-muted-foreground" },
  { value: "normal", label: "Normal", cls: "text-foreground" },
  { value: "high", label: "High", cls: "text-warning" },
  { value: "urgent", label: "Urgent", cls: "text-destructive" },
];
export const priorityLabel = (p: LeadPriority) => PRIORITIES.find((x) => x.value === p)?.label ?? p;

export const LOST_REASONS: { value: LostReason; label: string }[] = [
  { value: "price", label: "Price" },
  { value: "competitor", label: "Competitor" },
  { value: "timing", label: "Timing" },
  { value: "budget", label: "Budget" },
  { value: "not_qualified", label: "Not qualified" },
  { value: "other", label: "Other" },
];

export const TRANSFER_REASONS: { value: TransferReason; label: string }[] = [
  { value: "workload", label: "Workload" },
  { value: "territory_reassignment", label: "Territory reassignment" },
  { value: "employee_unavailable", label: "Employee unavailable" },
  { value: "employee_departure", label: "Employee departure" },
  { value: "management_decision", label: "Management decision" },
  { value: "other", label: "Other" },
];

export const COLLAB_ROLES: { value: CollaboratorRole; label: string; hint: string }[] = [
  { value: "viewer", label: "Viewer", hint: "Can view the lead" },
  { value: "contributor", label: "Contributor", hint: "Can add notes, activities and tasks" },
  { value: "editor", label: "Editor", hint: "Can also edit details and status" },
];

export const ROLES: { value: AppRole; label: string }[] = [
  { value: "developer", label: "Developer" },
  { value: "admin", label: "Admin" },
  { value: "manager", label: "Manager" },
  { value: "employee", label: "Employee" },
];

export const ACCOUNT_STATUS_LABEL: Record<AccountStatus, string> = {
  pending_verification: "Pending verification",
  pending_approval: "Pending approval",
  active: "Active",
  rejected: "Rejected",
  suspended: "Suspended",
  deactivated: "Deactivated",
};

export const ACTIVITY_LABEL: Record<ActivityType, string> = {
  project_lock_in: "Project lock-in",
  call: "Call",
  meeting: "Meeting",
  visit: "Site visit",
  note: "Note",
  email: "Email",
  check_in: "Check-in",
  lead_created: "Created",
  lead_assignment: "Assignment",
  lead_transfer: "Transfer",
  status_change: "Status change",
  collaborator_change: "Collaborators",
};
export const MANUAL_ACTIVITY_TYPES: ActivityType[] = [
  "call",
  "meeting",
  "visit",
  "note",
  "email",
  "check_in",
];

export const TASK_STATUSES: { value: TaskStatus; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

export function isTaskOverdue(t: { status: TaskStatus; due_at: string | null }, now = Date.now()) {
  return (
    (t.status === "pending" || t.status === "in_progress") &&
    !!t.due_at &&
    new Date(t.due_at).getTime() < now
  );
}

export function leadCode(n: number | null | undefined) {
  return n == null ? "" : `L-${String(n).padStart(5, "0")}`;
}

export function initials(name: string | null | undefined, fallback = "?") {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fallback;
  return (
    (parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")
  ).toUpperCase();
}

/** BDT amount in the Bangladeshi Lakh/Crore system, e.g. 10,000,000 → ৳1 Crore. Display only. */
export function formatMoney(v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  const short = (n: number) =>
    new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(n);
  if (a >= 1e7) return `${sign}৳${short(a / 1e7)} Crore`;
  if (a >= 1e5) return `${sign}৳${short(a / 1e5)} Lakh`;
  return `${sign}৳${new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(a)}`;
}

export function errMsg(e: unknown) {
  if (
    e &&
    typeof e === "object" &&
    "message" in e &&
    typeof (e as { message: unknown }).message === "string"
  )
    return (e as { message: string }).message;
  return "Something went wrong";
}

/** Role helpers mirrored from the database rules (UI only; the database enforces them). */
export function isAdminRole(r: AppRole | null | undefined) {
  return r === "developer" || r === "admin";
}
