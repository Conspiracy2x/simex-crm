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
  const headers = { "Cache-Control": "no-store" };
  if (
    !isScheduledSyncAuthorized(request.headers.get("authorization"), process.env["CRON_SECRET"])
  ) {
    return new Response("Unauthorized", { status: 401, headers });
  }
  let token: string | null;
  try {
    const lease = await workspaceRpc(supabaseAdmin, "comm_begin_scheduled_sync", undefined);
    if (lease.error) throw lease.error;
    token = lease.data;
  } catch {
    return Response.json(
      { heartbeatRecorded: false, error: "Scheduler lease unavailable" },
      {
        status: 503,
        headers,
      },
    );
  }
  if (!token) {
    return Response.json({ heartbeatRecorded: false, skipped: "busy" }, { status: 409, headers });
  }

  const deadline = Date.now() + 25000;
  let failures = 0;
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
  try {
    const { data: accounts, error } = await supabaseAdmin
      .from("comm_accounts")
      .select("id")
      .eq("channel", "email")
      .is("owner_id", null)
      .filter("employee_managed", "eq", false)
      .eq("status", "connected")
      .order("last_synced_at", { ascending: true, nullsFirst: true })
      .limit(10)
      .abortSignal(AbortSignal.timeout(5000));
    if (error) throw error;
    for (const account of accounts ?? []) {
      if (Date.now() >= deadline) {
        failures++;
        break;
      }
      try {
        const result = await syncMailbox(account.id, deadline);
        imported += result.imported;
        if (result.partial) partialMailboxes++;
        if (result.skipped) busyMailboxes++;
      } catch {
        failures++;
      }
    }
  } catch {
    failures++;
  }
  let heartbeatRecorded = false;
  try {
    const heartbeat = await workspaceRpc(supabaseAdmin, "comm_finish_scheduled_sync", {
      _token: token,
      _failures: failures,
    });
    heartbeatRecorded = !heartbeat.error && heartbeat.data === true;
  } catch {
    // Still return structured diagnostics if the database cannot save the heartbeat.
  }
  if (!heartbeatRecorded) failures++;
  if (failures)
    console.warn("Communications scheduler completed with failures", {
      failures,
      heartbeatRecorded,
    });
  return Response.json(
    { imported, recovered, media, partialMailboxes, busyMailboxes, failures, heartbeatRecorded },
    { status: failures ? 503 : 200, headers },
  );
}
