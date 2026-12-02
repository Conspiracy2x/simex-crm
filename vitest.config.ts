import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    env: {
      VITE_SUPABASE_URL: "https://supabase.test.invalid",
      VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_placeholder",
    },
  },
  resolve: {
    alias: [
      {
        find: /^@\/integrations\/supabase\/client$/,
        replacement: path.resolve(__dirname, "src/integrations/supabase/app-client.ts"),
      },
      { find: "@", replacement: path.resolve(__dirname, "src") },
    ],
  },
});
