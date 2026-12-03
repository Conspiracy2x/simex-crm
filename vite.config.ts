import { fileURLToPath } from "node:url";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { loadEnv, type Plugin } from "vite";
import { readSupabaseConfig } from "./src/integrations/supabase/public-config";

const supabaseConfiguration: Plugin = {
  name: "simex-supabase-configuration",
  config(_config, { command, mode }) {
    const env = loadEnv(mode, process.cwd(), "");
    const browser = readSupabaseConfig(
      env["VITE_SUPABASE_URL"],
      env["VITE_SUPABASE_PUBLISHABLE_KEY"],
      ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"],
    );
    if (
      new URL(browser.url).hostname === "mmeqyxtliivvxwzrahtd.supabase.co" &&
      (command === "serve" || env["VERCEL_ENV"] !== "production")
    ) {
      throw new Error("Use a disposable Supabase project for local development and preview.");
    }
    if (env["VERCEL"] === "1" || env["SUPABASE_URL"] || env["SUPABASE_PUBLISHABLE_KEY"]) {
      const server = readSupabaseConfig(env["SUPABASE_URL"], env["SUPABASE_PUBLISHABLE_KEY"], [
        "SUPABASE_URL",
        "SUPABASE_PUBLISHABLE_KEY",
      ]);
      if (browser.url !== server.url || browser.key !== server.key) {
        throw new Error("Browser and server Supabase configuration must match.");
      }
    }

    if (command === "serve") {
      // Only the public configuration is mirrored for local server functions.
      process.env["SUPABASE_URL"] ??= browser.url;
      process.env["SUPABASE_PUBLISHABLE_KEY"] ??= browser.key;
      for (const [name, value] of Object.entries(env)) {
        if (/^(SUPABASE_|META_WHATSAPP_|WHATSAPP_|COMM_|LOVABLE_API_KEY$)/.test(name)) {
          process.env[name] ??= value;
        }
      }
    }
  },
};

export default defineConfig({
  tanstackStart: { server: { entry: "server" } },
  vite: {
    plugins: [supabaseConfiguration],
    resolve: {
      alias: [
        {
          find: /^@\/integrations\/supabase\/client$/,
          replacement: fileURLToPath(
            new URL("./src/integrations/supabase/app-client.ts", import.meta.url),
          ),
        },
      ],
    },
  },
});
