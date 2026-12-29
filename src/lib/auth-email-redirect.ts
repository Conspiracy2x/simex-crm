import { isProductionSupabase } from "@/integrations/supabase/public-config";

export const CRM_PRODUCTION_ORIGIN = "https://simex-crm.vercel.app";

export function authEmailRedirect(
  path: "/pending" | "/reset-password" | "/auth-callback",
  origin = window.location.origin,
  supabaseUrl = import.meta.env["VITE_SUPABASE_URL"],
) {
  if (!["/pending", "/reset-password", "/auth-callback"].includes(path))
    throw new Error("Invalid authentication destination");
  const loopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
  const local =
    !isProductionSupabase(supabaseUrl) && loopback.test(origin) && loopback.test(supabaseUrl ?? "");
  return new URL(path, local ? origin : CRM_PRODUCTION_ORIGIN).href;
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
      response.ok || response.status === 429
        ? (retryAfterTime(response.headers.get("Retry-After")) ?? Date.now() + 60000)
        : null;
  }
  return response;
};

export function getRecoveryRetryAt() {
  return recoveryRetryAt && recoveryRetryAt > Date.now() ? recoveryRetryAt : null;
}
