import { workspaceRpc, type ClaimedWebhook } from "./managed";
/** Durable WhatsApp inbox processing, recovery, media storage and outbound sending (server only). */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { MAX_ATTACHMENT_BYTES, toWhatsappRecipient } from "./rules";
import { parseWhatsAppChange } from "./whatsapp-payload";
import { type EmployeeMeta } from "./meta-whatsapp.server";
import { loadEmployeeWhatsApp } from "./employee-whatsapp.server";
import { downloadWhatsAppMedia, sendWhatsApp, waErrorMessage } from "./whatsapp.server";

export function backoffMinutes(attempts: number) {
  return Math.min(360, 2 ** Math.min(attempts, 9));
}

function safeName(name: string) {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "attachment";
}

function entryBusinessId(payload: Json) {
  const entry = (payload as { entry?: { id?: string }[] } | null)?.entry?.[0]?.id;
  return typeof entry === "string" && /^\d+$/.test(entry) ? entry : null;
}

async function whatsappAccounts(phone: string, waba: string | null) {
  if (!waba) return [];
  const { data, error } = await supabaseAdmin
    .from("comm_accounts")
    .select("id, organization_id, address, settings, status, owner_id")
    .eq("channel", "whatsapp")
    .eq("settings->>phone_number_id", phone)
    .eq("settings->>waba_id", waba);
  if (error) throw new Error("WhatsApp account lookup failed");
  return data ?? [];
}

/** Applies one stored delivery. Throws when it must be retried. */
async function applyEvent(row: ClaimedWebhook) {
  const parsed = parseWhatsAppChange(row.event, row.payload);
  const historyDeclined =
    row.event === "whatsapp.history" && parsed.errors.some((error) => error.code === "2593109");
  const accounts =
    parsed.phoneNumberId &&
    (parsed.messages.length || parsed.statuses.length || parsed.accountEvent || historyDeclined)
      ? await whatsappAccounts(parsed.phoneNumberId, entryBusinessId(row.payload))
      : [];
  if (
    parsed.phoneNumberId &&
    entryBusinessId(row.payload) &&
    accounts.length === 0 &&
    (parsed.messages.length || parsed.statuses.length || historyDeclined)
  ) {
    throw new Error("Waiting for the verified office account to finish connecting.");
  }
  const live = accounts.filter((entry) => entry.owner_id && entry.status !== "disconnected");
  if (live.length > 1) throw new Error("Office WhatsApp number matches multiple active accounts.");
  const account = live[0];
  const orgId = account?.organization_id ?? accounts[0]?.organization_id ?? row.organization_id;
  for (const [i, s] of parsed.statuses.entries()) {
    if (!accounts.length) continue;
    const { data: known, error: messageError } = await supabaseAdmin
      .from("comm_messages")
      .select("account_id")
      .eq("provider_message_id", s.provider_message_id)
      .in(
        "account_id",
        accounts.map((item) => item.id),
      )
      .limit(2);
    if (messageError) throw new Error("WhatsApp delivery status could not be matched.");
    // Do not update either history if the provider ID is ambiguous.
    const target =
      known?.length === 1 ? known[0]?.account_id : known?.length === 0 ? account?.id : undefined;
    if (!target) continue;
    const { error } = await workspaceRpc(supabaseAdmin, "comm_record_account_status", {
      _account: target,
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
  if (account && (parsed.messages.length || parsed.accountEvent)) {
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
  if (
    account &&
    (historyDeclined || (row.event === "whatsapp.history" && parsed.messages.length))
  ) {
    const { error } = await supabaseAdmin
      .from("comm_accounts")
      .update(
        historyDeclined
          ? { sync_status: "history_declined" }
          : { last_synced_at: new Date().toISOString(), sync_status: null },
      )
      .eq("id", account.id)
      .neq("status", "disconnected");
    if (error) throw new Error("WhatsApp history status could not be recorded.");
  }
  if (parsed.errors.length)
    console.error(
      "WhatsApp account reported provider errors",
      row.delivery_id,
      parsed.errors.length,
    );
  return orgId;
}

async function processEventSafely(row: ClaimedWebhook) {
  let organization: string | null = row.organization_id;
  let failure: string | null = null;
  try {
    organization = await applyEvent(row);
  } catch (error) {
    failure = error instanceof Error ? error.message : "WhatsApp processing failed";
  }
  const { data, error } = await workspaceRpc(supabaseAdmin, "comm_finish_webhook", {
    _id: row.id,
    _claim: row.claim_token,
    _organization: organization,
    _error: failure,
    _retry_at: failure
      ? new Date(Date.now() + backoffMinutes(row.attempts + 1) * 60000).toISOString()
      : null,
  });
  if (error || !data || failure) {
    console.error(
      "WhatsApp event needs recovery",
      row.id,
      error?.code ?? (failure ? "processing" : "claim"),
    );
    return false;
  }
  return true;
}

/** Claims due Meta events. Legacy events stay available for reviewed recovery only. */
export async function runRecovery(
  opts: { events?: number; media?: number; deadline?: number; deliveryIds?: string[] } = {},
) {
  const deadline = opts.deadline ?? Date.now() + 8000;
  const { data: due, error } = await workspaceRpc(supabaseAdmin, "comm_claim_webhooks", {
    _limit: opts.events ?? 5,
    _ids: opts.deliveryIds ?? null,
    _exclude: [],
  });
  if (error) throw new Error("WhatsApp retry queue could not be claimed");
  let events = 0;
  let failures = 0;
  for (const row of due ?? []) {
    if (Date.now() > deadline) break;
    if (await processEventSafely(row)) events++;
    else failures++;
  }
  const media =
    (opts.media ?? 2) > 0 && Date.now() < deadline
      ? await processPendingMedia(opts.media ?? 2, deadline)
      : 0;
  return { events, media, failures };
}

export async function processPendingMedia(limit: number, deadline: number) {
  const { data, error } = await supabaseAdmin
    .from("comm_attachments")
    .select(
      "id, organization_id, message_id, file_name, mime_type, provider_media_id, attempts, comm_messages!inner(account_id, comm_accounts!inner(status))",
    )
    .eq("comm_messages.comm_accounts.status", "connected")
    .eq("status", "pending")
    .not("provider_media_id", "is", null)
    .lte("next_attempt_at", new Date().toISOString())
    .order("next_attempt_at")
    .limit(limit);
  if (error) throw new Error("WhatsApp media recovery queue could not be read");
  let done = 0;
  for (const a of data ?? []) {
    if (Date.now() > deadline) break;
    const now = new Date();
    const { data: claimed, error: claimError } = await supabaseAdmin
      .from("comm_attachments")
      .update({ next_attempt_at: new Date(now.getTime() + 120_000).toISOString() })
      .eq("id", a.id)
      .eq("status", "pending")
      .lte("next_attempt_at", now.toISOString())
      .select("id")
      .maybeSingle();
    if (claimError) throw new Error("WhatsApp media recovery could not claim the attachment");
    if (!claimed) continue;
    try {
      const link = a.comm_messages as unknown as { account_id: string };
      const credentials = await loadEmployeeWhatsApp(link.account_id);
      const r = await downloadWhatsAppMedia(
        a.provider_media_id!,
        MAX_ATTACHMENT_BYTES,
        credentials,
      );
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
      "id, body, sender_id, organization_id, account_id, conversation_id, comm_conversations!inner(contact_address), comm_attachments(id, bucket, storage_path, file_name, mime_type)",
    )
    .eq("id", messageId)
    .single();
  if (error || !msg) throw new Error(`Prepared message missing: ${error?.message}`);
  const to = toWhatsappRecipient(
    (msg.comm_conversations as unknown as { contact_address: string }).contact_address,
  );
  let payload: Record<string, unknown>;
  let credentials: EmployeeMeta;
  try {
    if (!msg.sender_id) throw new Error("The employee responsible for this send is unavailable.");
    credentials = await loadEmployeeWhatsApp(msg.account_id, msg.sender_id);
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
    r = await sendWhatsApp(payload, credentials);
  } catch {
    const message = "WhatsApp did not confirm the send. Check the conversation before retrying.";
    await markOutbound(messageId, null, false, message);
    return { ok: false as const, error: message };
  }
  if (!r.ok) {
    const errorCode = (r.body as { error?: { code?: number } } | null)?.error?.code;
    if (r.status === 401 || errorCode === 190 || errorCode === 102) {
      await supabaseAdmin
        .from("comm_accounts")
        .update({
          status: "error",
          last_error: "Meta rejected the access token. Reconnect this office number.",
        })
        .eq("id", msg.account_id)
        .eq("owner_id", msg.sender_id)
        .eq("status", "connected");
    }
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
