import { workspaceRpc } from "./managed";
/** Durable WhatsApp inbox processing, recovery, media storage and outbound sending (server only). */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { MAX_ATTACHMENT_BYTES, toWhatsappRecipient } from "./rules";
import { parseWhatsAppChange } from "./whatsapp-payload";
import { metaPhoneIds, whatsappOrganization, whatsappProvider } from "./meta-whatsapp.server";
import { downloadWhatsAppMedia, sendWhatsApp, waErrorMessage, waRequest } from "./whatsapp.server";

type EventRow = {
  id: string;
  delivery_id: string;
  event: string;
  payload: Json;
  processed_at: string | null;
  attempts: number;
};

export function backoffMinutes(attempts: number) {
  return Math.min(360, 2 ** Math.min(attempts, 9));
}

function safeName(name: string) {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "attachment";
}

function accountPhone(settings: unknown) {
  const id = (settings as Record<string, unknown> | null)?.["phone_number_id"];
  return typeof id === "string" ? id : undefined;
}

async function whatsappAccount(phoneNumberId: string | null, statusesOnly: boolean) {
  const organizationId = whatsappOrganization();
  const direct = whatsappProvider() === "meta";
  if (direct && (!phoneNumberId || !metaPhoneIds().includes(phoneNumberId))) return null;
  let query = supabaseAdmin
    .from("comm_accounts")
    .select("id, organization_id, address, settings, status")
    .eq("organization_id", organizationId)
    .eq("channel", "whatsapp");
  if (!statusesOnly) query = query.neq("status", "disconnected");
  const { data, error } = await query;
  if (error) throw new Error("WhatsApp account lookup failed");
  const matches = (data ?? []).filter(
    (a) => !phoneNumberId || accountPhone(a.settings) === phoneNumberId,
  );
  if (matches.length > 1) throw new Error("WhatsApp account configuration is ambiguous");
  return matches[0] ?? null;
}

/** Applies one stored delivery. Throws when it must be retried. */
export async function applyEvent(row: EventRow) {
  const parsed = parseWhatsAppChange(row.event, row.payload);
  const orgId = whatsappOrganization();
  const hasMessages = parsed.messages.length > 0 || parsed.accountEvent !== null;
  const account =
    hasMessages || parsed.statuses.length
      ? await whatsappAccount(parsed.phoneNumberId, !hasMessages)
      : null;
  if ((hasMessages || parsed.statuses.length) && !account) {
    throw new Error("No matching WhatsApp account in the configured organization");
  }
  for (const [i, s] of parsed.statuses.entries()) {
    if (!account) break;
    const { error } = await workspaceRpc(supabaseAdmin, "comm_record_account_status", {
      _account: account.id,
      _delivery: row.delivery_id,
      _idx: i,
      _pid: s.provider_message_id,
      _status: s.status,
      _ts: s.provider_timestamp,
      _errors: (s.errors ?? null) as Json,
      _recipient: s.recipient,
    });
    if (error) throw new Error(`Status update failed: ${error.message}`);
  }
  if (account && hasMessages) {
    for (const m of parsed.messages) {
      const { error } = await supabaseAdmin.rpc("comm_ingest", {
        _account: account.id,
        _m: m as unknown as Json,
      });
      if (error) throw new Error(`Message save failed: ${error.message}`);
    }
    if (parsed.accountEvent) {
      const ev = parsed.accountEvent;
      const affectsUs =
        ev.event !== "ACCOUNT_DELETED" || ev.phoneNumber === account.address.replace(/\D/g, "");
      if (affectsUs && (ev.disables || ev.event === "ACCOUNT_RECONNECTED")) {
        await supabaseAdmin
          .from("comm_accounts")
          .update(
            ev.disables
              ? {
                  status: "error",
                  last_error: `WhatsApp reported ${ev.event}. Check your WhatsApp provider before sending.`,
                }
              : { status: "connected", last_error: null },
          )
          .eq("id", account.id)
          .neq("status", "disconnected");
      }
    }
  }
  if (parsed.errors.length)
    console.error("WhatsApp account notice", row.delivery_id, JSON.stringify(parsed.errors));
  const { error } = await supabaseAdmin
    .from("whatsapp_webhook_events")
    .update({
      processed_at: new Date().toISOString(),
      processing_error: null,
      ...(orgId ? { organization_id: orgId } : {}),
    })
    .eq("id", row.id);
  if (error) throw new Error(`Could not mark delivery processed: ${error.message}`);
}

export async function processEventSafely(row: EventRow) {
  try {
    await applyEvent(row);
    return true;
  } catch (e) {
    const attempts = row.attempts + 1;
    await supabaseAdmin
      .from("whatsapp_webhook_events")
      .update({
        attempts,
        processing_error: (e as Error).message.slice(0, 500),
        next_attempt_at: new Date(Date.now() + backoffMinutes(attempts) * 60000).toISOString(),
      })
      .eq("id", row.id);
    console.error("WhatsApp delivery processing failed", row.delivery_id, (e as Error).message);
    return false;
  }
}

/** Retries unfinished deliveries and media, oldest due first; failures move back by their backoff, so none starve the rest. */
export async function runRecovery(
  opts: { events?: number; media?: number; deadline?: number; excludeEventIds?: string[] } = {},
) {
  const deadline = opts.deadline ?? Date.now() + 8000;
  const organizationId = whatsappOrganization();
  let query = supabaseAdmin
    .from("whatsapp_webhook_events")
    .select("id, delivery_id, event, payload, processed_at, attempts")
    .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
    .is("processed_at", null)
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at")
    .limit(opts.events ?? 5);
  for (const id of opts.excludeEventIds ?? []) query = query.neq("id", id);
  const { data: due, error } = await query;
  if (error) throw new Error("WhatsApp retry queue could not be read");
  let events = 0;
  for (const row of due ?? []) {
    if (Date.now() > deadline) break;
    if (await processEventSafely(row as EventRow)) events++;
  }
  const media = Date.now() < deadline ? await processPendingMedia(opts.media ?? 2, deadline) : 0;
  return { events, media };
}

export async function processPendingMedia(limit: number, deadline: number) {
  const { data } = await supabaseAdmin
    .from("comm_attachments")
    .select("id, organization_id, message_id, file_name, mime_type, provider_media_id, attempts")
    .eq("organization_id", whatsappOrganization())
    .eq("status", "pending")
    .not("provider_media_id", "is", null)
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at")
    .limit(limit);
  let done = 0;
  for (const a of data ?? []) {
    if (Date.now() > deadline) break;
    try {
      const r = await downloadWhatsAppMedia(a.provider_media_id!, MAX_ATTACHMENT_BYTES);
      if (r.tooLarge) {
        await supabaseAdmin
          .from("comm_attachments")
          .update({
            status: "skipped",
            size_bytes: r.size,
            last_error: "Larger than 20 MB; open WhatsApp to view it",
          })
          .eq("id", a.id);
        continue;
      }
      const path = `wa/${a.organization_id}/${a.id}/${safeName(a.file_name)}`;
      const up = await supabaseAdmin.storage
        .from("comm-attachments")
        .upload(path, r.bytes, { contentType: r.mimeType, upsert: true });
      if (up.error) throw new Error(up.error.message);
      const { error } = await supabaseAdmin
        .from("comm_attachments")
        .update({
          status: "stored",
          storage_path: path,
          size_bytes: r.size,
          mime_type: r.mimeType,
          last_error: null,
        })
        .eq("id", a.id);
      if (error) throw new Error(error.message);
      done++;
    } catch (e) {
      const attempts = a.attempts + 1;
      await supabaseAdmin
        .from("comm_attachments")
        .update({
          attempts,
          status: attempts >= 6 ? "failed" : "pending",
          last_error: (e as Error).message.slice(0, 300),
          next_attempt_at: new Date(Date.now() + backoffMinutes(attempts) * 60000).toISOString(),
        })
        .eq("id", a.id);
    }
  }
  return done;
}

async function markOutbound(
  messageId: string,
  providerId: string | null,
  ok: boolean,
  error: string | null,
) {
  const { error: e } = await supabaseAdmin.rpc("comm_mark_outbound", {
    _message: messageId,
    _provider_id: providerId as string,
    _ok: ok,
    _error: (error ? { message: error } : null) as Json,
  });
  if (e) console.error("Could not record send result", messageId, e.code);
  return !e;
}

async function mediaLink(a: { bucket: string; storage_path: string | null }) {
  if (!a.storage_path) throw new Error("Attachment is not stored yet");
  const { data, error } = await supabaseAdmin.storage
    .from(a.bucket)
    .createSignedUrl(a.storage_path, 600);
  if (error || !data?.signedUrl)
    throw new Error(`Attachment could not be prepared: ${error?.message ?? "missing"}`);
  return data.signedUrl;
}

export type TemplateSend = { name: string; language: string; params: string[] };

/** Sends a prepared WhatsApp message and records Meta's message id or the exact failure. */
export async function sendPreparedWhatsApp(messageId: string, template: TemplateSend | null) {
  const { data: msg, error } = await supabaseAdmin
    .from("comm_messages")
    .select(
      "id, body, organization_id, account_id, conversation_id, comm_conversations!inner(contact_address), comm_attachments(id, bucket, storage_path, file_name, mime_type)",
    )
    .eq("id", messageId)
    .single();
  if (error || !msg) throw new Error(`Prepared message missing: ${error?.message}`);
  const to = toWhatsappRecipient(
    (msg.comm_conversations as unknown as { contact_address: string }).contact_address,
  );
  let payload: Record<string, unknown>;
  let phone: string | undefined;
  try {
    if (msg.organization_id !== whatsappOrganization())
      throw new Error("WhatsApp is not available for this organization");
    const { data: account } = await supabaseAdmin
      .from("comm_accounts")
      .select("status, settings")
      .eq("organization_id", msg.organization_id)
      .eq("channel", "whatsapp")
      .eq("id", msg.account_id)
      .maybeSingle();
    phone = accountPhone(account?.settings);
    if (
      account?.status !== "connected" ||
      (whatsappProvider() === "meta" && (!phone || !metaPhoneIds().includes(phone)))
    ) {
      throw new Error("Connect the configured business number before sending");
    }
    if (whatsappProvider() === "lovable") {
      const connection = await waRequest("/phone_number?fields=id");
      if (!connection.ok || (connection.body as { id?: string } | null)?.id !== phone) {
        throw new Error(
          "The Lovable connector number changed. Ask the Developer to reconnect it in SIMEX CRM.",
        );
      }
    }
    const att = msg.comm_attachments?.[0];
    if (template) {
      payload = {
        to,
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          ...(template.params.length
            ? {
                components: [
                  {
                    type: "body",
                    parameters: template.params.map((t) => ({ type: "text", text: t })),
                  },
                ],
              }
            : {}),
        },
      };
    } else if (att) {
      // The connector offers no media upload, so Meta fetches the file once from a 10-minute link that only goes into this send request.
      const link = await mediaLink(att);
      const kind = att.mime_type.startsWith("image/")
        ? "image"
        : att.mime_type.startsWith("video/")
          ? "video"
          : "document";
      payload = {
        to,
        type: kind,
        [kind]: {
          link,
          ...(msg.body ? { caption: msg.body.slice(0, 1024) } : {}),
          ...(kind === "document" ? { filename: att.file_name } : {}),
        },
      };
      await supabaseAdmin.from("comm_messages").update({ kind }).eq("id", messageId);
    } else {
      payload = { to, type: "text", text: { body: msg.body, preview_url: true } };
    }
  } catch (e) {
    await markOutbound(messageId, null, false, (e as Error).message);
    return { ok: false as const, error: (e as Error).message };
  }
  let r;
  try {
    r = await sendWhatsApp(payload, phone);
  } catch {
    const message = "WhatsApp did not confirm the send. Check the conversation before retrying.";
    await markOutbound(messageId, null, false, message);
    return { ok: false as const, error: message };
  }
  if (!r.ok) {
    const m = waErrorMessage(r);
    await markOutbound(messageId, null, false, m);
    return { ok: false as const, error: m };
  }
  const wamid = (r.body as { messages?: { id?: string }[] } | null)?.messages?.[0]?.id ?? null;
  if (!wamid) {
    const message = "WhatsApp returned no message ID. Check the conversation before retrying.";
    await markOutbound(messageId, null, false, message);
    return { ok: false as const, error: message };
  }
  if (!(await markOutbound(messageId, wamid, true, null))) {
    return {
      ok: false as const,
      error:
        "WhatsApp accepted the message, but the CRM could not save its status. Check the conversation before resending.",
    };
  }
  return { ok: true as const };
}
