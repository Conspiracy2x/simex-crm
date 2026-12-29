import { fetchAuthWithRecoveryCooldown } from "@/lib/auth-email-redirect";
import { createClient } from "@supabase/supabase-js";
import { readSupabaseConfig } from "./public-config";

let client: ReturnType<typeof createClient> | undefined;

export function passwordLinkClient() {
  if (client) return client;
  const { url, key } = readSupabaseConfig(
    import.meta.env["VITE_SUPABASE_URL"],
    import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
    ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"],
  );
  let storage: Storage | undefined;
  try {
    storage = window.sessionStorage;
    storage.getItem("simex-password-link-storage-check");
  } catch {
    storage = undefined;
  }
  client = createClient(url, key, {
    global: { fetch: fetchAuthWithRecoveryCooldown },
    auth: {
      flowType: "pkce",
      storageKey: `simex-password-link:${new URL(url).host}`,
      ...(storage ? { storage } : { persistSession: false }),
      // The reset route checks the callback before accepting a session.
      detectSessionInUrl: false,
      autoRefreshToken: false,
    },
  });
  return client;
}

// Auth JS emits PASSWORD_RECOVERY when verifyOtp verifies a recovery token hash. Handle it
// only on the password-link client so it cannot trigger normal account navigation.
export async function verifyRecoveryLink(tokenHash: string) {
  const { auth } = passwordLinkClient();
  let recoveryConfirmed = false;
  const {
    data: { subscription },
  } = auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY" && session) recoveryConfirmed = true;
  });
  try {
    const { data, error } = await auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
    return { verified: recoveryConfirmed && !!data.session && !error, error };
  } finally {
    subscription.unsubscribe();
  }
}
