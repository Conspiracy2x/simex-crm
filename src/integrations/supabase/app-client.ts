import { createClient } from "@supabase/supabase-js";
import { fetchAuthWithRecoveryCooldown } from "@/lib/auth-email-redirect";
import { passwordRecoveryDestination, shouldInitializeAppSession } from "@/lib/password-recovery";
import { readSupabaseConfig } from "./public-config";
import type { Database } from "./types";
import { brokeredPreviewStorage } from "./previewAuthStorage";

const { url, key } = readSupabaseConfig(
  import.meta.env["VITE_SUPABASE_URL"],
  import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"],
);

if (typeof window !== "undefined") {
  const destination = passwordRecoveryDestination(window.location);
  if (destination) window.location.replace(destination);
}

export const supabase = createClient<Database>(url, key, {
  global: { fetch: fetchAuthWithRecoveryCooldown },
  auth: {
    storage: brokeredPreviewStorage(),
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: shouldInitializeAppSession,
  },
});
