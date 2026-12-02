import { timingSafeEqual } from "node:crypto";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { syncMailbox } from "./email.server";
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
    .is("owner_id", null)
    .eq("status", "connected")
    .order("last_synced_at", { ascending: true, nullsFirst: true })
    .limit(10);
  if (error) return new Response("Communications sync unavailable", { status: 503 });
  let failures = 0;
  if (accounts.some((account) => account.channel === "whatsapp")) {
    try {
      await runRecovery({ events: 8, media: 3, deadline: Date.now() + 6500 });
    } catch {
      failures++;
    }
  }
  let imported = 0;
  for (const account of accounts.filter((item) => item.channel === "email")) {
    if (Date.now() > deadline) break;
    try {
      imported += (await syncMailbox(account.id, deadline)).imported;
    } catch {
      failures++;
    }
  }
  return Response.json({ imported, failures }, { status: failures ? 503 : 200 });
}
