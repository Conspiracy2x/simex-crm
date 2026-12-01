/** Client-safe communication rules shared by the inbox, composer and server code. */
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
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
export function isUnread(lastInboundAt: string | null | undefined, lastReadAt: string | null | undefined) {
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
