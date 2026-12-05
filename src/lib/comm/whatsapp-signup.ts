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
const signupSession = z.object({
  phone_number_id: assetId.optional(),
  messaging_account_ids: z.array(assetId).max(25).optional(),
  waba_id: assetId.optional(),
  is_on_biz_app: z.boolean().optional(),
});
export function readWhatsAppSignupEvent(origin: string, raw: unknown) {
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
  const { event } = parsed.data;
  if (event === "CANCEL") return { event: "cancel" as const };
  if (event === "ERROR") return { event: "error" as const };
  if (event !== "FINISH" && event !== "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") return null;
  const session = signupSession.safeParse(parsed.data.data ?? {});
  if (!session.success) return null;
  const { data } = session;
  return {
    event: "finish" as const,
    phone: data.phone_number_id,
    wabas: data.messaging_account_ids ?? (data.waba_id ? [data.waba_id] : []),
    coexistence: data.is_on_biz_app ?? event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
  };
}
