import { verifyWebhookRequest } from "@lovable.dev/webhooks-js";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import {
  metaDeliveries,
  verifyMetaChallenge,
  verifyMetaSignature,
  whatsappOrganization,
  whatsappProvider,
} from "./meta-whatsapp.server";
import { processEventSafely, runRecovery } from "./processing.server";
import { readBounded } from "./whatsapp.server";

const maxBodyBytes = 4 * 1024 * 1024;

export function verifyWebhook(request: Request) {
  if (whatsappProvider() !== "meta") return new Response(null, { status: 405 });
  const challenge = verifyMetaChallenge(new URL(request.url));
  return challenge ? new Response(challenge) : new Response("Verification denied", { status: 403 });
}

async function deliveries(request: Request) {
  if (whatsappProvider() === "meta") {
    if (!process.env["META_WHATSAPP_APP_SECRET"]?.trim()) {
      return new Response("Not configured", { status: 503 });
    }
    const raw = await readBounded(new Response(request.body), maxBodyBytes);
    if (!verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"))) {
      return new Response("Invalid signature", { status: 401 });
    }
    return metaDeliveries(JSON.parse(new TextDecoder().decode(raw)));
  }
  const secret = process.env["WHATSAPP_API_KEY"];
  if (!secret) return new Response("Not configured", { status: 503 });
  let payload: unknown;
  try {
    ({ payload } = await verifyWebhookRequest({ req: request, secret, maxBodyBytes }));
    if (payload == null) return new Response("Invalid payload", { status: 400 });
  } catch {
    return new Response("Invalid signature", { status: 401 });
  }
  const deliveryId = request.headers.get("x-lovable-delivery")?.trim();
  const event = request.headers.get("x-lovable-event")?.trim();
  if (!deliveryId || !event || deliveryId.length > 200 || event.length > 100) {
    return new Response("Missing delivery headers", { status: 400 });
  }
  return [{ deliveryId, event, payload }];
}

export async function receiveWebhook(request: Request) {
  let organizationId: string;
  try {
    organizationId = whatsappOrganization();
  } catch {
    return new Response("Not configured", { status: 503 });
  }

  let incoming;
  try {
    incoming = await deliveries(request);
  } catch {
    return new Response("Invalid webhook request", { status: 400 });
  }
  if (incoming instanceof Response) return incoming;
  if (incoming.length === 0) return new Response("ok");

  const { error: writeError } = await supabaseAdmin.from("whatsapp_webhook_events").upsert(
    incoming.map(({ deliveryId, event, payload }) => ({
      delivery_id: deliveryId,
      event,
      payload: payload as NonNullable<Json>,
      organization_id: organizationId,
    })),
    { onConflict: "delivery_id", ignoreDuplicates: true },
  );
  if (writeError) {
    console.error("WhatsApp inbox write failed", writeError.code);
    return new Response("Storage unavailable", { status: 503 });
  }

  // Persist the entire batch before attempting any provider or storage processing.
  const { data: rows, error: readError } = await supabaseAdmin
    .from("whatsapp_webhook_events")
    .select("id, delivery_id, event, payload, processed_at, attempts")
    .in(
      "delivery_id",
      incoming.slice(0, 4).map(({ deliveryId }) => deliveryId),
    )
    .or(`organization_id.is.null,organization_id.eq.${organizationId}`)
    .is("processed_at", null)
    .limit(4);
  if (readError) return new Response("Storage unavailable", { status: 503 });
  const deadline = Date.now() + 3500;
  const processedIds: string[] = [];
  let retry = false;
  for (const row of rows ?? []) {
    if (Date.now() > deadline) break;
    processedIds.push(row.id);
    if (!(await processEventSafely(row))) retry = true;
  }
  if (Date.now() < deadline) {
    await runRecovery({ events: 2, media: 1, deadline, excludeEventIds: processedIds }).catch(() =>
      console.error("WhatsApp recovery failed"),
    );
  }
  return new Response(retry ? "Delivery stored for retry" : "ok", { status: retry ? 503 : 200 });
}
