/** Client-safe communication rules shared by the inbox, composer and server code. */
import type { AccessLevel, EmailScope } from "./managed";

export function emailReplyNotice(
  scope: EmailScope | null | undefined,
  access: AccessLevel | undefined,
  accountStatus: string | undefined,
) {
  if (scope === "private")
    return "This thread is protected private history. Replies from the company mailbox are disabled.";
  if (scope === "archived")
    return "This thread belongs to an archived mailbox. It is available for reading.";
  if (access === "view")
    return "You have View Only access to company email. Ask the Developer for Full Communication access to reply.";
  if (accountStatus && accountStatus !== "connected")
    return "This mailbox is disconnected or unavailable. Ask the Developer to check its connection.";
  return "You can read this thread. Replying requires Full Communication access and permission to contribute to its linked lead, if any.";
}

/** Flag a missed five-minute schedule after allowing two additional run intervals. */
export function isSchedulerHeartbeatStale(finishedAt: string, now = Date.now()) {
  const finished = Date.parse(finishedAt);
  return !Number.isFinite(finished) || now - finished >= 15 * 60_000;
}

export const DELIVERY_REPORT_KIND = "delivery_report";

/** Older imported mail has no MIME classification. Require both a mail-system sender and a report subject. */
export function isDeliveryReport(message: {
  kind?: string;
  from_address?: string | null;
  subject?: string | null;
}) {
  if (message.kind === DELIVERY_REPORT_KIND) return true;
  const sender = message.from_address?.trim().toLowerCase().split("@")[0];
  return (
    (sender === "mailer-daemon" || sender === "postmaster") &&
    /^(?:delivery status notification|delivery (?:failure|failed|incomplete)|mail delivery failed|undelivered mail|undeliverable|failure notice)\b/i.test(
      message.subject?.trim() ?? "",
    )
  );
}

export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
export function formatBytes(n: number | null | undefined) {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
export const MAX_EMAIL_FETCH_BYTES = 8 * 1024 * 1024;

/** Free-form WhatsApp replies are allowed only within 24 hours of the customer's last message. */
export function canSendFreeform(lastInboundAt: string | null | undefined, now = Date.now()) {
  if (!lastInboundAt) return false;
  const t = Date.parse(lastInboundAt);
  return Number.isFinite(t) && now - t < WHATSAPP_WINDOW_MS;
}

/** Digits-only E.164 without the leading +, as WhatsApp expects. */
export function whatsappDigits(input: string | null | undefined) {
  return (input ?? "").replace(/\D/g, "");
}

/** Bangladeshi local numbers (01XXXXXXXXX) become 8801XXXXXXXXX; other numbers must carry their country code. */
export function toWhatsappRecipient(input: string | null | undefined) {
  const d = whatsappDigits(input);
  if (/^01\d{9}$/.test(d)) return `88${d}`;
  if (/^1\d{9}$/.test(d)) return `880${d}`;
  return d;
}

export function isValidWhatsappRecipient(digits: string) {
  return /^[1-9]\d{7,14}$/.test(digits);
}

export const EMAIL_RE = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;
export function parseAddressList(input: string | null | undefined) {
  return (input ?? "")
    .split(/[,;\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
export function invalidAddresses(list: string[]) {
  return list.filter((a) => !EMAIL_RE.test(a));
}

/** Message-IDs are stored with angle brackets so references from any client match. */
export function normalizeMessageId(id: string | null | undefined) {
  const v = (id ?? "").trim();
  if (!v) return null;
  return v.startsWith("<") ? v : `<${v}>`;
}
export function splitReferences(refs: string | string[] | null | undefined) {
  const text = Array.isArray(refs) ? refs.join(" ") : (refs ?? "");
  return (text.match(/<[^<>\s]+>/g) ?? []).slice(-20);
}

export function replySubject(subject: string | null | undefined) {
  const s = (subject ?? "").trim();
  if (!s) return "Re: (no subject)";
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}
export function forwardSubject(subject: string | null | undefined) {
  const s = (subject ?? "").trim();
  return /^fwd?:/i.test(s) ? s : `Fwd: ${s || "(no subject)"}`;
}

/** Delivery rank used in the UI; the database keeps the full callback history. */
export const STATUS_LABEL: Record<string, string> = {
  pending: "Sending",
  accepted: "Accepted",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Failed",
  received: "Received",
};

/** A conversation is unread for a person when a customer message arrived after they last opened it. */
export function isUnread(
  lastInboundAt: string | null | undefined,
  lastReadAt: string | null | undefined,
) {
  if (!lastInboundAt) return false;
  if (!lastReadAt) return true;
  return Date.parse(lastInboundAt) > Date.parse(lastReadAt);
}

/** Count the positional {{n}} placeholders a template body needs. */
export function templateParamCount(text: string | null | undefined) {
  const nums = [...(text ?? "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  return nums.length ? Math.max(...nums) : 0;
}
export function fillTemplate(text: string, params: string[]) {
  return text.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? `{{${n}}}`);
}

/** Inbox folders. Archiving is per person and a newer customer message brings the conversation back to the inbox. */
export type Folder = "inbox" | "sent" | "drafts" | "archived";
export function isArchived(
  archivedAt: string | null | undefined,
  lastInboundAt: string | null | undefined,
) {
  if (!archivedAt) return false;
  if (!lastInboundAt) return true;
  return Date.parse(lastInboundAt) <= Date.parse(archivedAt);
}
export function inFolder(
  folder: Folder,
  c: { last_inbound_at: string | null; last_outbound_at: string | null },
  state: { archivedAt?: string | null | undefined; hasDraft: boolean },
) {
  const archived = isArchived(state.archivedAt, c.last_inbound_at);
  if (folder === "archived") return archived;
  if (folder === "sent") return !!c.last_outbound_at;
  if (folder === "drafts") return state.hasDraft;
  return !archived;
}

/** Recipients for Reply and Reply all, never including the mailbox's own address. */
export function replyRecipients(
  m: {
    direction: "inbound" | "outbound";
    from_address: string | null;
    to_addresses: string[];
    cc_addresses: string[];
  },
  myAddress: string,
  all: boolean,
) {
  const mine = myAddress.trim().toLowerCase();
  const clean = (list: (string | null)[], exclude: Set<string>) => {
    const out: string[] = [];
    for (const raw of list) {
      const a = (raw ?? "").trim().toLowerCase();
      if (!a || a === mine || exclude.has(a)) continue;
      exclude.add(a);
      out.push(a);
    }
    return out;
  };
  const seen = new Set<string>();
  const primary = m.direction === "inbound" ? [m.from_address] : m.to_addresses;
  const to = clean(
    all ? [...primary, ...(m.direction === "inbound" ? m.to_addresses : [])] : primary,
    seen,
  );
  const cc = all ? clean(m.cc_addresses, seen) : [];
  return { to, cc };
}

export const TEMPLATE_NAME_RE = /^[a-z0-9_]{1,512}$/;
/** Checks a new WhatsApp template body before it is sent to Meta for review; returns a problem or null. */
export function templateBodyProblem(body: string) {
  const text = body.trim();
  if (!text) return "Write the message text";
  if (text.length > 1024) return "Keep the message under 1024 characters";
  const nums = [...text.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
  const unique = [...new Set(nums)].sort((a, b) => a - b);
  if (unique.some((n, i) => n !== i + 1)) return "Number the fields in order: {{1}}, {{2}}, {{3}}…";
  if (/^\{\{\d+\}\}/.test(text) || /\{\{\d+\}\}[.!?]?$/.test(text))
    return "Start and end the message with words, not a field";
  const words = text
    .replace(/\{\{\d+\}\}/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
  if (unique.length && words < unique.length * 3 + 2)
    return "Add more words around the fields — Meta rejects short messages with many fields";
  return null;
}

export function mailboxSyncLabel(result: {
  state: "current" | "partial" | "busy" | "disconnected" | "failed";
  imported: number;
}) {
  if (result.state === "failed") return "Mailbox synchronization failed.";
  if (result.state === "busy") return "The mailbox is already syncing or no longer connected.";
  if (result.state === "disconnected") return "No connected company mailbox is available.";
  if (result.state === "partial") return "Mailbox synced partially. The next run will continue.";
  return result.imported
    ? `${result.imported} new email${result.imported === 1 ? "" : "s"}`
    : "The company mailbox is up to date.";
}
