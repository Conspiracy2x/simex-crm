export function readSupabaseConfig(
  rawUrl: string | undefined,
  rawKey: string | undefined,
  names?: readonly [urlName: string, keyName: string],
) {
  const key = rawKey?.trim();
  if (!rawUrl?.trim() || !key) {
    const missing = names ? names.filter((_, index) => !(index === 0 ? rawUrl?.trim() : key)) : [];
    throw new Error(
      "Set the browser and server Supabase URL and publishable key for this environment." +
        (missing.length
          ? ` Missing or empty: ${missing.join(", ")}. An empty hosting variable overrides the committed .env value.`
          : ""),
    );
  }
  const url = new URL(rawUrl.trim());
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Supabase URL must be an HTTPS origin or an HTTP loopback origin.");
  }
  if (!key.startsWith("sb_publishable_")) {
    // Accept old Supabase anon JWTs, but reject any JWT that carries a privileged role.
    try {
      const payload = JSON.parse(atob(key.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/")));
      if (payload.role !== "anon") throw new Error();
    } catch {
      throw new Error("Use a Supabase publishable key or legacy anon key in public configuration.");
    }
  }
  return { url: url.origin, key };
}

const PRODUCTION_SUPABASE_HOST = "mmeqyxtliivvxwzrahtd.supabase.co";

export function isProductionSupabase(url: string | undefined) {
  if (!url) return false;
  try {
    return new URL(url).hostname.replace(/\.$/, "") === PRODUCTION_SUPABASE_HOST;
  } catch {
    return false;
  }
}

export function assertSupabaseEnvironment(
  url: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  allowsProduction: boolean,
) {
  if (
    isProductionSupabase(url) &&
    (!allowsProduction || env["VERCEL"] !== "1" || env["VERCEL_ENV"] !== "production")
  ) {
    throw new Error("The production Supabase project is available only in Vercel Production.");
  }
}
