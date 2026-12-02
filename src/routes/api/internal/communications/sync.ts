import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/internal/communications/sync")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await import("@/lib/comm/workspace-sync.server")).runScheduledSync(request),
    },
  },
});
