import { supabaseAdmin } from "@/integrations/supabase/client.server";
import type { Json } from "@/integrations/supabase/types";
import { encryptEmployeeWhatsApp } from "./employee-whatsapp.server";
import { workspaceRpc } from "./managed";
import type { EmployeeMeta } from "./meta-whatsapp.server";
import {
  authorizeWhatsAppSignup,
  finishWhatsAppProviderSetup,
  requestCoexistenceSync,
  WhatsAppSignupError,
} from "./whatsapp-signup.server";
import type { SignupTrace, WhatsAppSignupConfig, WhatsAppSignupInput } from "./whatsapp-signup";

type AccountSettings = { [key: string]: Json | undefined };

export async function saveWhatsAppConnection(
  input: WhatsAppSignupInput,
  config: WhatsAppSignupConfig,
  organization: string,
  owner: string,
  onCodeExchanged?: () => void,
  trace?: SignupTrace,
) {
  const verified = await authorizeWhatsAppSignup(input, config, onCodeExchanged, trace);
  const { account, address } = verified;

  // Preflight before provider changes. The service-only switch RPC rechecks under its locks.
  const byPhone = await supabaseAdmin
    .from("comm_accounts")
    .select("organization_id, owner_id, employee_managed")
    .eq("channel", "whatsapp")
    .eq("settings->>phone_number_id", account.phone)
    .overrideTypes<
      { organization_id: string; owner_id: string | null; employee_managed: boolean }[],
      { merge: false }
    >();
  const byAddress = await supabaseAdmin
    .from("comm_accounts")
    .select("owner_id, settings")
    .eq("organization_id", organization)
    .eq("channel", "whatsapp")
    .filter("employee_managed", "eq", true)
    .eq("address", address)
    .maybeSingle();
  if (byPhone.error || byAddress.error)
    throw new WhatsAppSignupError(
      "The CRM could not verify the office account assignment. Try again shortly.",
      "ownership",
    );
  if (
    byPhone.data.some(
      (row) =>
        row.organization_id !== organization || (row.employee_managed && row.owner_id !== owner),
    ) ||
    (byAddress.data && byAddress.data.owner_id !== owner)
  ) {
    throw new WhatsAppSignupError(
      "This office number is already assigned. Ask a Developer to review the assignment.",
      "ownership",
    );
  }
  const previous = byAddress.data?.settings as AccountSettings | null | undefined;
  if (
    previous &&
    (previous["phone_number_id"] !== account.phone || previous["waba_id"] !== account.waba)
  ) {
    throw new WhatsAppSignupError(
      "Meta returned a different identity for this saved office number. Ask a Developer to review the account migration.",
      "ownership",
    );
  }

  await finishWhatsAppProviderSetup(verified, config, trace);
  const ciphertext = await encryptEmployeeWhatsApp(account.token, {
    ...account,
    owner,
    organization,
  }).catch(() => {
    throw new WhatsAppSignupError(
      "The CRM could not encrypt the verified credentials. Ask a Developer to check the server encryption key.",
      "encryption",
    );
  });
  trace?.passed.push("encryption");
  const settings: AccountSettings = {
    phone_number_id: account.phone,
    waba_id: account.waba,
    is_on_biz_app: verified.coexistence,
    connection_method: "embedded_signup",
    connected_at: new Date().toISOString(),
    connection_id: crypto.randomUUID(),
    token_expires_at: verified.expiresAt,
    phone_history_state: verified.coexistence
      ? previous?.["history_request_id"]
        ? "requested"
        : "pending"
      : null,
    contact_request_id: previous?.["contact_request_id"] ?? null,
    history_request_id: previous?.["history_request_id"] ?? null,
  };
  const { data: id, error } = await workspaceRpc(supabaseAdmin, "comm_switch_account", {
    _actor: owner,
    _channel: "whatsapp",
    _display_name: verified.phone.verified_name || "Office WhatsApp",
    _address: address,
    _ciphertext: ciphertext,
    _settings: settings,
  });
  if (error?.code === "42501" || error?.code === "23505") {
    throw new WhatsAppSignupError(
      "This office number could not be assigned. Ask a Developer to review the assignment.",
      "saved",
    );
  }
  if (error || !id)
    throw new WhatsAppSignupError(
      "The verified office account could not be saved. Ask a Developer to check the CRM database connection.",
      "saved",
    );
  trace?.passed.push("saved");
  const info =
    verified.coexistence && !settings["history_request_id"]
      ? "Office WhatsApp connected. Request eligible phone history separately after confirming consent in Meta."
      : "Office WhatsApp connected.";
  return { id, info };
}

export async function syncWhatsAppPhoneHistory(
  accountId: string,
  owner: string,
  current: Json | undefined,
  account: EmployeeMeta,
) {
  const settings = current as AccountSettings | null;
  if (!settings || settings["is_on_biz_app"] !== true)
    throw new WhatsAppSignupError("This connection does not support phone-app history.");
  if (settings["history_request_id"]) return true;
  const state = settings["phone_history_state"];
  if (state === "requesting")
    throw new WhatsAppSignupError("A history request is already in progress. Check again shortly.");
  const connectionField = settings["connection_id"] ? "connection_id" : "connected_at";
  const connection = settings[connectionField];
  if (typeof connection !== "string")
    throw new WhatsAppSignupError("Reconnect the office number before requesting history.");

  async function update(next: AccountSettings, expected: Json | undefined) {
    const query = supabaseAdmin
      .from("comm_accounts")
      .update({ settings: next })
      .eq("id", accountId)
      .eq("owner_id", owner)
      .eq("status", "connected")
      .eq(`settings->>${connectionField}`, connection as string);
    const { data, error } = await (
      typeof expected === "string"
        ? query.eq("settings->>phone_history_state", expected)
        : query.is("settings->>phone_history_state", null)
    )
      .select("id")
      .maybeSingle();
    if (error) throw new Error("Phone history status could not be saved");
    return !!data;
  }

  const next: AccountSettings = { ...settings, phone_history_state: "requesting" };
  if (!(await update(next, state))) {
    throw new WhatsAppSignupError(
      "The account changed or a history request is in progress. Refresh and try again.",
    );
  }
  try {
    if (!next["contact_request_id"]) {
      next["contact_request_id"] = await requestCoexistenceSync(account, "smb_app_state_sync");
      if (!(await update(next, "requesting"))) return false;
    }
    if (next["contact_request_id"]) {
      next["history_request_id"] = await requestCoexistenceSync(account, "history");
    }
  } catch {
    // Leave a retryable state. A reconnect never erases a recorded successful import request.
  }
  next["phone_history_state"] = next["history_request_id"] ? "requested" : "unavailable";
  return (await update(next, "requesting")) && !!next["history_request_id"];
}
