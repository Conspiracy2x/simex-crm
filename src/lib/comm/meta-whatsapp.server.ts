import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const env = (name: string) => process.env[name]?.trim();

export function whatsappProvider() {
  const mode = env("WHATSAPP_PROVIDER") ?? "meta";
  if (mode !== "meta" && mode !== "lovable")
    throw new Error("Invalid WhatsApp provider configuration.");
  return mode;
}

export function whatsappOrganization() {
  const id = env("WHATSAPP_ORGANIZATION_ID");
  if (!id || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("WhatsApp is unavailable. Configure its organization on the CRM server.");
  }
  return id.toLowerCase();
}

function required(name: string, pattern: RegExp) {
  const value = env(name);
  if (!value || !pattern.test(value)) {
    throw new Error(
      "WhatsApp is unavailable. Ask a Developer to check the Meta settings on the CRM server.",
    );
  }
  return value;
}

export function metaPhoneIds() {
  const defaults = required("META_WHATSAPP_PHONE_NUMBER_ID", /^\d+$/);
  const extra = (env("META_WHATSAPP_ADDITIONAL_PHONE_IDS") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (extra.length > 15 || extra.some((id) => !/^\d+$/.test(id))) {
    throw new Error("The additional WhatsApp numbers are not configured correctly.");
  }
  return [...new Set([defaults, ...extra])];
}

export function metaIdentity(selected?: string) {
  const eligible = metaPhoneIds();
  const phone = selected ?? eligible[0]!;
  if (!eligible.includes(phone))
    throw new Error("This WhatsApp number is not configured for SIMEX CRM.");
  return { phone, waba: required("META_WHATSAPP_WABA_ID", /^\d+$/) };
}

export function metaRequest(path: string, selected?: string) {
  const { phone, waba } = metaIdentity(selected);
  const version = required("META_WHATSAPP_API_VERSION", /^v\d+\.0$/);
  const token = required("META_WHATSAPP_ACCESS_TOKEN", /^\S+$/);
  const [endpoint, query] = path.split("?", 2);
  const suffix = query ? `?${query}` : "";
  let resource: string;
  if (endpoint === "/phone_number") resource = phone;
  else if (endpoint === "/messages" || endpoint === "/smb_app_data") resource = phone + endpoint;
  else if (endpoint === "/message_templates") resource = waba + endpoint;
  else if (/^\/media\/\d+$/.test(endpoint ?? "")) resource = endpoint!.slice(7);
  else throw new Error("Unsupported WhatsApp provider operation.");
  return {
    url: `https://graph.facebook.com/${version}/${resource}${suffix}`,
    headers: { Authorization: `Bearer ${token}` },
  };
}

export type EmployeeMeta = { phone: string; waba: string; token: string; embedded?: boolean };

export function employeeMetaTarget(path: string, account: EmployeeMeta) {
  if (
    !/^\d+$/.test(account.phone) ||
    !/^\d+$/.test(account.waba) ||
    !account.token ||
    /\s/.test(account.token)
  ) {
    throw new Error("Invalid office WhatsApp provider configuration.");
  }
  const version = required("META_WHATSAPP_API_VERSION", /^v\d+\.0$/);
  const [endpoint, query] = path.split("?", 2);
  let resource: string;
  if (endpoint === "/phone_number") resource = account.phone;
  else if (endpoint === "/waba") resource = account.waba;
  else if (endpoint === "/messages" || endpoint === "/smb_app_data" || endpoint === "/register")
    resource = account.phone + endpoint;
  else if (
    endpoint === "/message_templates" ||
    endpoint === "/phone_numbers" ||
    endpoint === "/subscribed_apps"
  ) {
    resource = account.waba + endpoint;
  } else if (/^\/media\/\d+$/.test(endpoint ?? "")) resource = endpoint!.slice(7);
  else throw new Error("Unsupported WhatsApp provider operation.");
  const url = new URL(
    `https://graph.facebook.com/${version}/${resource}${query ? `?${query}` : ""}`,
  );
  if (account.embedded) {
    const secret = required("META_WHATSAPP_APP_SECRET", /^\S+$/);
    url.searchParams.set(
      "appsecret_proof",
      createHmac("sha256", secret).update(account.token).digest("hex"),
    );
  }
  return { url: url.toString(), headers: { Authorization: `Bearer ${account.token}` } };
}

export function metaMediaRequest(rawUrl: string, account?: EmployeeMeta) {
  const url = new URL(rawUrl);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !["lookaside.fbsbx.com", "lookaside.facebook.com"].includes(url.hostname)
  ) {
    throw new Error("WhatsApp returned an unexpected media host.");
  }
  const token = account?.token ?? required("META_WHATSAPP_ACCESS_TOKEN", /^\S+$/);
  return { url, headers: { Authorization: `Bearer ${token}` } };
}

function equal(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyMetaChallenge(url: URL) {
  const token = env("META_WHATSAPP_VERIFY_TOKEN");
  const challenge = url.searchParams.get("hub.challenge");
  return token &&
    challenge &&
    url.searchParams.get("hub.mode") === "subscribe" &&
    equal(token, url.searchParams.get("hub.verify_token") ?? "")
    ? challenge
    : null;
}

export function verifyMetaSignature(body: Uint8Array, signature: string | null) {
  const secret = env("META_WHATSAPP_APP_SECRET");
  if (!secret) throw new Error("WhatsApp webhook is not configured.");
  const expected = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return equal(expected, signature ?? "");
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Keep the existing single-change event format used by the durable inbox. */
export function metaDeliveries(payload: unknown, employeeMode = false) {
  const legacy = employeeMode ? null : metaIdentity();
  const phones = employeeMode ? [] : metaPhoneIds();
  const deliveries = [];
  for (const rawEntry of list(record(payload)["entry"])) {
    const entry = record(rawEntry);
    const waba = String(entry["id"] ?? "");
    if (!/^\d+$/.test(waba) || (legacy && legacy.waba !== waba)) continue;
    for (const rawChange of list(entry["changes"])) {
      const change = record(rawChange);
      const field = change["field"];
      if (typeof field !== "string" || !/^[a-z_]{1,70}$/.test(field)) continue;
      const value = record(change["value"]);
      const metadata = record(value["metadata"]);
      const target = metadata["phone_number_id"];
      const phone =
        target == null && field === "account_update" && phones.length === 1
          ? phones[0]
          : String(target ?? "");
      if (!phone || !/^\d+$/.test(phone) || (!employeeMode && !phones.includes(phone))) continue;
      const event = `whatsapp.${field}`;
      const envelope = {
        entry: [
          {
            id: waba,
            changes: [
              {
                field,
                value: {
                  ...value,
                  metadata: { ...metadata, phone_number_id: phone },
                },
              },
            ],
          },
        ],
      };
      const deliveryId = `meta:${createHash("sha256").update(JSON.stringify(envelope)).digest("hex")}`;
      deliveries.push({ deliveryId, event, payload: envelope });
    }
  }
  return deliveries;
}
