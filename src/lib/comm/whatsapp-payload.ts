/** Turns one verified WhatsApp webhook change into ingest actions; pure so it can be tested. */
type J = Record<string, unknown>;
const obj = (v: unknown): J => (v && typeof v === "object" && !Array.isArray(v) ? (v as J) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null =>
  typeof v === "string" && v.length ? v : typeof v === "number" ? String(v) : null;

export type IngestAttachment = {
  file_name: string;
  mime_type: string;
  provider_media_id: string;
  size_bytes?: number | null;
};
export type IngestMessage = {
  direction: "inbound" | "outbound";
  provider_message_id: string;
  contact_address: string;
  contact_name?: string | null;
  from_address: string | null;
  to: string[];
  body: string;
  kind: string;
  provider_timestamp: string | null;
  attachments: IngestAttachment[];
  notify: boolean;
  status?: string;
};
export type StatusUpdate = {
  provider_message_id: string;
  status: string;
  provider_timestamp: string | null;
  errors: unknown[] | null;
  recipient: string | null;
};
export type ParsedChange = {
  phoneNumberId: string | null;
  businessNumber: string | null;
  messages: IngestMessage[];
  statuses: StatusUpdate[];
  accountEvent: { event: string; disables: boolean; phoneNumber: string | null } | null;
  errors: { code: string | null; title: string | null; message: string | null }[];
};

export function unixToIso(v: unknown) {
  const s = str(v);
  if (!s) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return null;
  return new Date(n * 1000).toISOString();
}

const MEDIA_TYPES = ["image", "document", "audio", "video", "sticker"] as const;
const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
};

/** Body text and media for one WhatsApp message object of any type. */
export function describeMessage(m: J): {
  body: string;
  kind: string;
  attachments: IngestAttachment[];
} {
  const type = str(m["type"]) ?? "unknown";
  if (type === "text")
    return { body: str(obj(m["text"])["body"]) ?? "", kind: "text", attachments: [] };
  if ((MEDIA_TYPES as readonly string[]).includes(type)) {
    const media = obj(m[type]);
    const id = str(media["id"]);
    const mime = str(media["mime_type"])?.split(";")[0]?.trim() ?? "application/octet-stream";
    const name =
      str(media["filename"]) ?? `${type}-${(id ?? "file").slice(-8)}.${EXT[mime] ?? "bin"}`;
    return {
      body: str(media["caption"]) ?? "",
      kind: type === "sticker" ? "image" : type,
      attachments: id ? [{ file_name: name, mime_type: mime, provider_media_id: id }] : [],
    };
  }
  if (type === "location") {
    const l = obj(m["location"]);
    const label = [str(l["name"]), str(l["address"])].filter(Boolean).join(", ");
    return {
      body: `Location: ${str(l["latitude"])}, ${str(l["longitude"])}${label ? ` (${label})` : ""}`,
      kind: "location",
      attachments: [],
    };
  }
  if (type === "contacts") {
    const names = arr(m["contacts"])
      .map((c) => str(obj(obj(c)["name"])["formatted_name"]))
      .filter(Boolean);
    return {
      body: `Shared contact: ${names.join(", ") || "contact card"}`,
      kind: "contacts",
      attachments: [],
    };
  }
  if (type === "reaction") {
    const r = obj(m["reaction"]);
    return {
      body: str(r["emoji"]) ? `Reacted ${str(r["emoji"])}` : "Removed a reaction",
      kind: "reaction",
      attachments: [],
    };
  }
  if (type === "button")
    return { body: str(obj(m["button"])["text"]) ?? "", kind: "text", attachments: [] };
  if (type === "interactive") {
    const i = obj(m["interactive"]);
    const reply = obj(i["button_reply"] ?? i["list_reply"]);
    return { body: str(reply["title"]) ?? "Interactive reply", kind: "text", attachments: [] };
  }
  return {
    body: "Message type not supported in the CRM yet — open WhatsApp to view it",
    kind: "unsupported",
    attachments: [],
  };
}

const DISABLING = new Set(["PARTNER_REMOVED", "PARTNER_APP_UNINSTALLED", "ACCOUNT_OFFBOARDED"]);

export function parseWhatsAppChange(event: string, payload: unknown): ParsedChange {
  const entry = obj(arr(obj(payload)["entry"])[0]);
  const change = obj(arr(entry["changes"])[0]);
  const value = obj(change["value"]);
  const meta = obj(value["metadata"]);
  const businessNumber = str(meta["display_phone_number"])?.replace(/\D/g, "") ?? null;
  const out: ParsedChange = {
    phoneNumberId: str(meta["phone_number_id"]),
    businessNumber,
    messages: [],
    statuses: [],
    accountEvent: null,
    errors: [],
  };
  const names = new Map<string, string>();
  for (const c of arr(value["contacts"])) {
    const id = str(obj(c)["wa_id"]);
    const name = str(obj(obj(c)["profile"])["name"]);
    if (id && name) names.set(id, name);
  }
  for (const raw of arr(value["messages"])) {
    const m = obj(raw);
    const id = str(m["id"]);
    const from = str(m["from"]);
    if (!id || !from) continue;
    const d = describeMessage(m);
    out.messages.push({
      direction: "inbound",
      provider_message_id: id,
      contact_address: from,
      contact_name: names.get(from) ?? null,
      from_address: from,
      to: businessNumber ? [businessNumber] : [],
      body: d.body,
      kind: d.kind,
      provider_timestamp: unixToIso(m["timestamp"]),
      attachments: d.attachments,
      notify: true,
    });
  }
  for (const raw of arr(value["message_echoes"])) {
    const m = obj(raw);
    const id = str(m["id"]);
    const to = str(m["to"]);
    if (!id || !to) continue;
    const d = describeMessage(m);
    out.messages.push({
      direction: "outbound",
      provider_message_id: id,
      contact_address: to,
      from_address: str(m["from"]) ?? businessNumber,
      to: [to],
      body: d.body,
      kind: d.kind,
      provider_timestamp: unixToIso(m["timestamp"]),
      attachments: d.attachments,
      notify: false,
      status: "sent",
    });
  }
  for (const h of arr(value["history"])) {
    for (const t of arr(obj(h)["threads"])) {
      const contact = str(obj(t)["id"]);
      if (!contact) continue;
      for (const raw of arr(obj(t)["messages"])) {
        const m = obj(raw);
        const id = str(m["id"]);
        if (!id) continue;
        const from = str(m["from"]);
        const outbound = !!from && from !== contact;
        const d = describeMessage(m);
        out.messages.push({
          direction: outbound ? "outbound" : "inbound",
          provider_message_id: id,
          contact_address: contact,
          from_address: from,
          to: outbound ? [contact] : businessNumber ? [businessNumber] : [],
          body: d.body,
          kind: d.kind,
          provider_timestamp: unixToIso(m["timestamp"]),
          attachments: d.attachments,
          notify: false,
          ...(outbound ? { status: "sent" } : {}),
        });
      }
    }
  }
  for (const raw of arr(value["statuses"])) {
    const s = obj(raw);
    const id = str(s["id"]);
    const status = str(s["status"]);
    if (!id || !status) continue;
    out.statuses.push({
      provider_message_id: id,
      status,
      provider_timestamp: unixToIso(s["timestamp"]),
      errors: arr(s["errors"]).length ? arr(s["errors"]) : null,
      recipient: str(s["recipient_id"]),
    });
  }
  for (const raw of arr(value["errors"])) {
    const e = obj(raw);
    out.errors.push({ code: str(e["code"]), title: str(e["title"]), message: str(e["message"]) });
  }
  if (event === "whatsapp.account_update") {
    const ev = str(value["event"]) ?? "UNKNOWN";
    const banned =
      ev === "DISABLED_UPDATE" && str(obj(value["ban_info"])["waba_ban_state"]) === "DISABLE";
    const phoneNumber = str(value["phone_number"])?.replace(/\D/g, "") ?? null;
    out.accountEvent = {
      event: ev,
      disables: DISABLING.has(ev) || banned || ev === "ACCOUNT_DELETED",
      phoneNumber,
    };
  }
  return out;
}
