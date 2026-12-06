import { z } from "zod";

const assetId = z.string().regex(/^\d{1,32}$/);
export const whatsappSignupInput = z.object({
  code: z
    .string()
    .min(8)
    .max(4096)
    .regex(/^[\x21-\x7e]+$/),
  phone: assetId.optional(),
  wabas: z.array(assetId).max(25).default([]),
  coexistence: z.boolean().optional(),
});
export type WhatsAppSignupInput = z.infer<typeof whatsappSignupInput>;
export type WhatsAppSignupConfig = { appId: string; configId: string; version: string };

export const signupChecks = {
  token: "Token validated",
  permissions: "Required permissions verified",
  candidates: "WABA candidates resolved",
  waba: "Selected WABA verified",
  phone: "Selected phone resolved",
  ownership: "Phone ownership verified",
  coexistence: "Coexistence verified",
  webhook: "Webhook subscription verified",
  encryption: "Credentials encrypted",
  saved: "Account saved",
} as const;

export type SignupCheck = keyof typeof signupChecks;
export type SignupTargetState = "omitted" | "empty" | "restricted";
export type SignupTrace = {
  passed: SignupCheck[];
  failure?: SignupCheck;
  tokenType?: "USER" | "SYSTEM_USER" | "BUSINESS" | "OTHER";
  managementTargets?: SignupTargetState;
  messagingTargets?: SignupTargetState;
  candidateCount?: number;
  selectedCount?: number;
  phoneHint?: boolean;
};

const metaOrigins = new Set([
  "https://www.facebook.com",
  "https://web.facebook.com",
  "https://facebook.com",
  "https://business.facebook.com",
]);

const signupEvent = z.object({
  type: z.literal("WA_EMBEDDED_SIGNUP"),
  event: z.string(),
  data: z.unknown().optional(),
});
const providerId = z
  .union([assetId, z.number().int().positive().max(Number.MAX_SAFE_INTEGER)])
  .transform((id) => String(id).replace(/^0+/, ""))
  .pipe(assetId);
const accounts = z.array(providerId).max(25);
const signupSession = z.object({
  phone_number_id: providerId.optional(),
  messaging_account_ids: accounts.optional(),
  waba_id: providerId.optional(),
  waba_ids: accounts.optional(),
  is_on_biz_app: z.boolean().optional(),
});

const sessionFields = [
  "messaging_account_ids",
  "waba_id",
  "waba_ids",
  "phone_number_id",
  "business_id",
  "is_on_biz_app",
  "primary_waac_ids",
] as const;

function valueType(value: unknown) {
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

export type SignupSessionShape = {
  origin: string;
  name: "FINISH" | "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" | "CANCEL" | "ERROR" | "other";
  dataType: ReturnType<typeof valueType>;
  fields: Partial<Record<(typeof sessionFields)[number], ReturnType<typeof valueType>>>;
  otherFieldCount: number;
  messagingAccountCount?: number;
  result: "finish" | "incomplete" | "invalid" | "cancel" | "error" | "unrecognized";
};

function readSession(raw: unknown, coexistenceEvent: boolean) {
  const session = signupSession.safeParse(raw === undefined ? {} : raw);
  if (!session.success) return { event: "invalid" as const };
  const data = session.data;
  const current = [...new Set(data.messaging_account_ids)];
  const legacy = [...new Set(data.waba_ids)];
  if (
    current.length &&
    legacy.length &&
    (current.length !== legacy.length || legacy.some((id) => !current.includes(id)))
  ) {
    return { event: "invalid" as const };
  }
  const wabas = current.length ? current : legacy;
  if (data.waba_id && wabas.length && !wabas.includes(data.waba_id)) {
    return { event: "invalid" as const };
  }
  if (!wabas.length && data.waba_id) wabas.push(data.waba_id);
  if (!data.phone_number_id || !wabas.length) {
    return {
      event: "incomplete" as const,
      hasAccount: !!wabas.length,
      hasPhone: !!data.phone_number_id,
    };
  }
  return {
    event: "finish" as const,
    phone: data.phone_number_id,
    wabas,
    coexistence: coexistenceEvent || data.is_on_biz_app === true,
  };
}

export function readWhatsAppSignupEvent(
  origin: string,
  raw: unknown,
  inspect?: (shape: SignupSessionShape) => void,
) {
  if (!metaOrigins.has(origin)) return null;
  let value = raw;
  if (typeof raw === "string") {
    if (raw.length > 16384) return null;
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const parsed = signupEvent.safeParse(value);
  if (!parsed.success) return null;
  const { event, data } = parsed.data;
  const name =
    event === "FINISH" ||
    event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" ||
    event === "CANCEL" ||
    event === "ERROR"
      ? event
      : "other";
  const result =
    name === "CANCEL"
      ? { event: "cancel" as const }
      : name === "ERROR"
        ? { event: "error" as const }
        : name === "other"
          ? null
          : readSession(data, name === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING");
  if (inspect) {
    const payload =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    const fields: SignupSessionShape["fields"] = {};
    for (const field of sessionFields) {
      if (Object.hasOwn(payload, field)) fields[field] = valueType(payload[field]);
    }
    const messagingAccounts = payload["messaging_account_ids"];
    inspect({
      origin,
      name,
      dataType: valueType(data),
      fields,
      otherFieldCount: Object.keys(payload).length - Object.keys(fields).length,
      ...(Array.isArray(messagingAccounts)
        ? { messagingAccountCount: messagingAccounts.length }
        : {}),
      result: result?.event ?? "unrecognized",
    });
  }
  return result;
}
