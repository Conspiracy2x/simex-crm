import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/whatsapp/webhook")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await import("@/lib/comm/whatsapp-webhook.server")).verifyWebhook(request),
      POST: async ({ request }) =>
        (await import("@/lib/comm/whatsapp-webhook.server")).receiveWebhook(request),
    },
  },
});
