import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { decryptMailboxSecret, encryptMailboxSecret } from "./crypto.server";
import { type EmployeeMeta } from "./meta-whatsapp.server";
import { waRequest } from "./whatsapp.server";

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
  return { phone, waba, token };
}

/** Check the number belongs to the WABA, then subscribe the app attached to this Meta token. */
export async function verifyEmployeeWhatsApp(account: EmployeeMeta) {
  const appId = process.env["META_WHATSAPP_APP_ID"]?.trim();
  if (
    !appId ||
    !/^\d+$/.test(appId) ||
    !process.env["META_WHATSAPP_APP_SECRET"]?.trim() ||
    !process.env["META_WHATSAPP_VERIFY_TOKEN"]?.trim()
  ) {
    throw new Error("The CRM's official Meta WhatsApp app is not configured.");
  }
  const phone = await waRequest(
    "/phone_number?fields=id,display_phone_number,verified_name",
    {},
    account,
  );
  const identity = phone.body as {
    id?: string;
    display_phone_number?: string;
    verified_name?: string;
  } | null;
  if (!phone.ok || identity?.id !== account.phone || !identity.display_phone_number) {
    throw new Error(
      "Meta did not verify this office number. Check the Phone Number ID and access token.",
    );
  }
  const numbers = await waRequest("/phone_numbers?fields=id&limit=100", {}, account);
  const list = (numbers.body as { data?: { id?: string }[] } | null)?.data;
  if (!numbers.ok || !list?.some((item) => item.id === account.phone)) {
    throw new Error(
      "Meta did not confirm this phone number belongs to the supplied business account.",
    );
  }
  const subscription = await waRequest("/subscribed_apps", { method: "POST" }, account);
  if (!subscription.ok || (subscription.body as { success?: boolean } | null)?.success !== true) {
    throw new Error(
      "Meta did not authorize CRM webhook subscription. Check the token's business management permission.",
    );
  }
  const apps = await waRequest("/subscribed_apps", {}, account);
  const subscribed = (
    apps.body as { data?: { whatsapp_business_api_data?: { id?: string }; id?: string }[] } | null
  )?.data;
  if (
    !apps.ok ||
    !subscribed?.some((entry) => (entry.whatsapp_business_api_data?.id ?? entry.id) === appId)
  ) {
    throw new Error(
      "Meta did not confirm the SIMEX CRM app subscription. Use a token authorized for the CRM's Meta app.",
    );
  }
  return {
    address: identity.display_phone_number.replace(/\D/g, ""),
    name: identity.verified_name ?? "Office WhatsApp",
  };
}
