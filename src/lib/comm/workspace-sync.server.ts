import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { syncMailbox } from "./email.server";
import { workspaceRpc } from "./managed";
import { runRecovery } from "./processing.server";

export function isScheduledSyncAuthorized(value: string | null, secret: string | undefined) {
  if (!secret || secret.length < 32 || !value) return false;
  const supplied = Buffer.from(value);
  const expected = Buffer.from(`Bearer ${secret}`);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export async function runScheduledSync(request: Request) {
  if (
    !isScheduledSyncAuthorized(request.headers.get("authorization"), process.env["CRON_SECRET"])
  ) {
    return new Response("Unauthorized", { status: 401 });
  }
  const deadline = Date.now() + 25000;
  const { data: accounts, error } = await supabaseAdmin
    .from("comm_accounts")
    .select("id, channel")
    .eq("channel", "email")
    .is("owner_id", null)
    .eq("status", "connected")
    .order("last_synced_at", { ascending: true, nullsFirst: true })
    .limit(10);
  let failures = error ? 1 : 0;
  let recovered = 0;
  let media = 0;
  try {
    const result = await runRecovery({ events: 8, media: 3, deadline: Date.now() + 6500 });
    recovered = result.events;
    media = result.media;
    failures += result.failures;
  } catch {
    failures++;
  }
  let imported = 0;
  let partialMailboxes = 0;
  let busyMailboxes = 0;
  for (const account of accounts ?? []) {
    if (Date.now() > deadline) break;
    try {
      const result = await syncMailbox(account.id, deadline);
      imported += result.imported;
      if (result.partial) partialMailboxes++;
      if (result.skipped) busyMailboxes++;
    } catch {
      failures++;
    }
  }
  const heartbeat = await workspaceRpc(supabaseAdmin, "comm_record_sync_run", {
    _failures: failures,
  });
  if (heartbeat.error) failures++;
  return Response.json(
    { imported, recovered, media, partialMailboxes, busyMailboxes, failures },
    { status: failures ? 503 : 200 },
  );
}
