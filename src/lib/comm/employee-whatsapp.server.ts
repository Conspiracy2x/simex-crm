import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptMailboxSecret, encryptMailboxSecret } from "./crypto.server";
import { type EmployeeMeta } from "./meta-whatsapp.server";

type AccountIdentity = { organization: string; owner: string; waba: string; phone: string };
const binding = (a: AccountIdentity) =>
  JSON.stringify(["whatsapp", a.organization, a.owner, a.waba, a.phone]);

export async function encryptEmployeeWhatsApp(token: string, identity: AccountIdentity) {
  return encryptMailboxSecret(token, binding(identity));
}

export async function loadEmployeeWhatsApp(
  accountId: string,
  expectedOwner?: string,
): Promise<EmployeeMeta> {
  const { data: account, error } = await supabaseAdmin
    .from("comm_accounts")
    .select("id, organization_id, owner_id, status, settings")
    .eq("id", accountId)
    .eq("channel", "whatsapp")
    .maybeSingle();
  if (
    error ||
    !account?.owner_id ||
    account.status !== "connected" ||
    (expectedOwner && expectedOwner !== account.owner_id)
  ) {
    throw new Error("Connect your office WhatsApp account before continuing.");
  }
  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("status")
    .eq("id", account.owner_id)
    .eq("organization_id", account.organization_id)
    .maybeSingle();
  if (profile?.status !== "active") throw new Error("This office WhatsApp connection is inactive.");
  const settings = account.settings as Record<string, unknown> | null;
  const expiry = settings?.["token_expires_at"];
  if (typeof expiry === "string" && Date.parse(expiry) <= Date.now()) {
    throw new Error("Meta authorization expired. Reconnect this office WhatsApp account.");
  }
  const phone = settings?.["phone_number_id"];
  const waba = settings?.["waba_id"];
  if (typeof phone !== "string" || typeof waba !== "string")
    throw new Error("Reconnect this office WhatsApp account.");
  const { data: secret, error: secretError } = await supabaseAdmin
    .from("comm_account_secrets")
    .select("ciphertext")
    .eq("account_id", accountId)
    .maybeSingle();
  if (secretError || !secret?.ciphertext.startsWith("v3:"))
    throw new Error("Reconnect this office WhatsApp account.");
  let token: string;
  try {
    token = await decryptMailboxSecret(
      secret.ciphertext,
      binding({
        owner: account.owner_id,
        organization: account.organization_id,
        phone,
        waba,
      }),
    );
  } catch {
    throw new Error("The WhatsApp credential could not be unlocked. Reconnect the office account.");
  }
  return {
    phone,
    waba,
    token,
    ...(settings?.["connection_method"] === "embedded_signup" ? { embedded: true } : {}),
  };
}
