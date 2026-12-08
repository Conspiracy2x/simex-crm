import { z } from "zod";
import { securedMoney } from "@/lib/secured-money";

export const leadsLogCategories = {
  created: "New leads",
  updated: "Lead edits",
  lifecycle: "Deleted, archived or restored",
  progress: "Progress",
  value: "Project value",
  lock_in: "Project lock-in",
  status: "Status",
  assignment: "Assignments and transfers",
  location: "Location",
  contact: "Contact details",
  note: "Notes",
  follow_up: "Follow-ups",
  attachment: "Attachments",
  communication: "Email and WhatsApp",
  access: "Access and permissions",
  activity: "Calls, meetings and visits",
} as const;

const actionNames: Record<string, string> = {
  "lead.created": "Lead created",
  "lead.updated": "Lead information changed",
  "lead.deleted": "Lead deleted",
  "lead.archived": "Lead archived",
  "lead.restored": "Lead restored",
  "lead.assigned": "Lead assigned",
  "lead.transferred": "Lead transferred",
  "lead.status_changed": "Lead status changed",
  "lead.progress_updated": "Progress changed",
  "lead.project_locked": "Project locked in",
  "lead.project_automatically_locked": "Project automatically locked in",
  "lead.project_relocked": "Project locked in again",
  "lead.project_unlocked": "Project unlocked",
  "lead.project_revised": "Locked-in value revised",
  "lead.collaborator_added": "Lead collaborator access set",
  "lead.collaborator_removed": "Lead collaborator removed",
  "lead.transfer_requested": "Lead transfer requested",
  "lead.transfer_approved": "Lead transfer approved",
  "lead.transfer_rejected": "Lead transfer rejected",
  "file.uploaded": "Attachment added",
  "file.updated": "Attachment updated",
  "file.deleted": "Attachment removed",
  "note.added": "Lead note added",
  "note.updated": "Lead note edited",
  "note.deleted": "Lead note deleted",
  "follow_up.created": "Follow-up created",
  "follow_up.updated": "Follow-up changed",
  "follow_up.completed": "Follow-up completed",
  "follow_up.deleted": "Follow-up removed",
  "follow_up.linked": "Follow-up linked",
  "follow_up.unlinked": "Follow-up unlinked",
  "activity.call": "Call logged",
  "activity.meeting": "Meeting logged",
  "activity.visit": "Visit logged",
  "activity.email": "Email activity logged",
  "activity.check_in": "Check-in recorded",
  "communication.sent_email": "Email sent",
  "communication.received_email": "Email received",
  "communication.failed_email": "Email failed",
  "communication.sent_whatsapp": "WhatsApp message sent",
  "communication.received_whatsapp": "WhatsApp message received",
  "communication.failed_whatsapp": "WhatsApp message failed",
  "communication.note_added": "Conversation note added",
  "communication.note_edited": "Conversation note edited",
  "communication.note_removed": "Conversation note removed",
  "communication.link": "Conversation linked to lead",
  "communication.unlink": "Conversation unlinked from lead",
  "communication.reviewed_history_link": "Reviewed conversation linked to lead",
  "communication.target_changed": "Lead communication access changed",
  "communication.lead_contacts_updated": "Additional lead contacts updated",
};

const fieldNames: Record<string, string> = {
  company_category: "Company category",
  owner_id: "Assigned employee",
  team_id: "Team",
  user_id: "Collaborator",
  assigned_to: "Assigned employee",
  estimated_value: "Project value",
  value: "Locked-in value",
  boq_status: "BOQ status",
  boq_notes: "BOQ notes",
  phone: "Phone number",
  due_at: "Due date",
  next_follow_up_at: "Next follow-up",
  additional_contacts: "Additional contacts",
};

const date = new Intl.DateTimeFormat("en-BD", {
  timeZone: "Asia/Dhaka",
  dateStyle: "full",
});
const time = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Dhaka",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});
export const logDate = (value: string) => date.format(new Date(value));
export const logTime = (value: string) => time.format(new Date(value));

const change = z.object({
  field: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});
const event = z.object({
  action: z.string(),
  category: z.string(),
  description: z.string().nullable(),
  changes: z.array(change),
});
export const leadsLogPage = z.object({
  can_export: z.boolean(),
  total: z.number(),
  created: z.number(),
  updated: z.number(),
  deleted: z.number(),
  locked: z.number(),
  rows: z.array(
    z.object({
      id: z.string(),
      lead_id: z.string(),
      lead_name: z.string(),
      company_name: z.string().nullable(),
      actor_id: z.string().nullable(),
      employee_name: z.string(),
      team_name: z.string().nullable(),
      occurred_at: z.string(),
      active_lead: z.boolean(),
      details: z.array(event),
    }),
  ),
});
export type LeadLogEntry = z.infer<typeof leadsLogPage>["rows"][number];

function humanize(value: string) {
  return value.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

export function activityTitle(detail: LeadLogEntry["details"][number]) {
  if (detail.action === "file.updated") {
    if (detail.changes.some(({ field }) => field === "name"))
      return detail.changes.some(({ field }) => field === "direction")
        ? "File renamed and direction changed"
        : "File renamed";
    if (detail.changes.some(({ field }) => field === "direction")) return "File direction changed";
  }
  if (detail.action === "lead.updated" && detail.changes.length === 1) {
    return `${activityField(detail.changes[0]!.field)} changed`;
  }
  return actionNames[detail.action] ?? "Lead activity";
}

export const activityField = (field: string) => fieldNames[field] ?? humanize(field);

export function activityValue(
  field: string,
  value: string | null,
  employee: (id: string) => string | undefined,
  team: (id: string) => string | undefined,
) {
  if (value == null || value === "") return "—";
  if (field === "estimated_value" || field === "value") return securedMoney(value);
  if (field === "progress") return `${value}%`;
  if (["owner_id", "user_id", "assigned_to"].includes(field))
    return employee(value) || "Employee unavailable";
  if (field === "team_id") return team(value) || "Team unavailable";
  if (
    ["status", "priority", "method", "lost_reason", "role", "category", "direction"].includes(field)
  )
    return humanize(value);
  if (field === "due_at" || field === "next_follow_up_at") {
    if (Number.isFinite(Date.parse(value))) return `${logDate(value)} · ${logTime(value)}`;
  }
  return value;
}
