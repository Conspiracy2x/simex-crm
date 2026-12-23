import { createClient } from "@supabase/supabase-js";
import { readSupabaseConfig } from "./public-config";
import type { Database } from "./types";
import { brokeredPreviewStorage } from "./previewAuthStorage";

const { url, key } = readSupabaseConfig(
  import.meta.env["VITE_SUPABASE_URL"],
  import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"],
  ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"],
);

export const supabase = createClient<Database>(url, key, {
  auth: {
    storage: brokeredPreviewStorage(),
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: (url, params) =>
      url.pathname.replace(/\/$/, "") !== "/reset-password" &&
      Boolean(
        params["access_token"] ||
        params["error"] ||
        params["error_description"] ||
        params["error_code"],
      ),
  },
});
