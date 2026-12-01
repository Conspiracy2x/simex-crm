import { createFileRoute } from "@tanstack/react-router";
import { verifyWebhookRequest } from "@lovable.dev/webhooks-js";

/** Receives WhatsApp deliveries forwarded by Lovable: verify, store durably, then process. */
export const Route = createFileRoute("/api/public/whatsapp/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const started = Date.now();
        const secret = process.env["WHATSAPP_API_KEY"];
        if (!secret) return new Response("Not configured", { status: 500 });
        let payload: unknown;
        try {
          ({ payload } = await verifyWebhookRequest({ req: request, secret, maxBodyBytes: 4 * 1024 * 1024 }));
        } catch {
          return new Response("Invalid signature", { status: 401 });
        }
        const deliveryId = request.headers.get("x-lovable-delivery")?.trim();
        const event = request.headers.get("x-lovable-event")?.trim();
        if (!deliveryId || !event || deliveryId.length > 200 || event.length > 100) {
          return new Response("Missing delivery headers", { status: 400 });
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { processEventSafely, runRecovery } = await import("@/lib/comm/processing.server");
        const { error: insertError } = await supabaseAdmin
          .from("whatsapp_webhook_events")
          .upsert({ delivery_id: deliveryId, event, payload: payload as never }, { onConflict: "delivery_id", ignoreDuplicates: true });
        if (insertError) {
          console.error("WhatsApp inbox write failed", insertError.message);
          return new Response("Storage unavailable", { status: 503 });
        }
        const { data: row, error: readError } = await supabaseAdmin
          .from("whatsapp_webhook_events")
          .select("id, delivery_id, event, payload, processed_at, attempts")
          .eq("delivery_id", deliveryId)
          .single();
        if (readError || !row) return new Response("Storage unavailable", { status: 503 });
        if (!row.processed_at) {
          const ok = await processEventSafely(row);
          // A failed delivery stays stored with a retry time; recovery below and on inbox refresh picks it up.
          if (!ok && row.attempts === 0 && !(await isWaitingForAccount(row.id, supabaseAdmin))) {
            return new Response("Processing failed", { status: 500 });
          }
        }
        if (Date.now() - started < 1500) {
          await runRecovery({ events: 2, media: 1, deadline: started + 3500 }).catch((e: Error) =>
            console.error("WhatsApp recovery failed", e.message),
          );
        }
        return new Response("ok");
      },
    },
  },
});

async function isWaitingForAccount(id: string, sb: typeof import("@/integrations/supabase/client.server").supabaseAdmin) {
  const { data } = await sb.from("whatsapp_webhook_events").select("processing_error").eq("id", id).single();
  return !!data?.processing_error?.startsWith("No connected WhatsApp account");
}
