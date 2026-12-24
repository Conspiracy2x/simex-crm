import { isProductionSupabase } from "@/integrations/supabase/public-config";

export const CRM_PRODUCTION_ORIGIN = "https://simex-crm.vercel.app";

export function authEmailRedirect(
  path: "/pending" | "/reset-password",
  origin = window.location.origin,
  supabaseUrl = import.meta.env["VITE_SUPABASE_URL"],
) {
  return new URL(path, isProductionSupabase(supabaseUrl) ? CRM_PRODUCTION_ORIGIN : origin).href;
}

export function retryAfterTime(header: string | null, now = Date.now()) {
  if (!header?.trim()) return null;
  const until = /^\d+$/.test(header.trim()) ? now + Number(header) * 1000 : Date.parse(header);
  return Number.isFinite(until) && until > now ? until : null;
}

let recoveryRetryAt: number | null = null;

export const fetchAuthWithRecoveryCooldown: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (new URL(url).pathname === "/auth/v1/recover") {
    recoveryRetryAt =
      response.status === 429 ? retryAfterTime(response.headers.get("Retry-After")) : null;
  }
  return response;
};

export function getRecoveryRetryAt() {
  return recoveryRetryAt && recoveryRetryAt > Date.now() ? recoveryRetryAt : null;
}
