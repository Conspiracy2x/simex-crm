// @vitest-environment node
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertSupabaseEnvironment,
  readSupabaseConfig,
} from "@/integrations/supabase/public-config";
import { encryptMailboxSecret, decryptMailboxSecret } from "@/lib/comm/crypto.server";
import { mailboxBinding, validateMailboxHosts } from "@/lib/comm/mailbox-config.server";
import {
  metaDeliveries,
  metaMediaRequest,
  verifyMetaChallenge,
  verifyMetaSignature,
} from "@/lib/comm/meta-whatsapp.server";
import { waRequest } from "@/lib/comm/whatsapp.server";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("environment-safe Supabase configuration", () => {
  it("uses the configured origin and rejects privileged keys", () => {
    expect(readSupabaseConfig("https://test.invalid/", "sb_publishable_fixture").url).toBe(
      "https://test.invalid",
    );
    expect(() => readSupabaseConfig("https://test.invalid", "sb_secret_fixture")).toThrow();
    const key = (role: string) =>
      `header.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
    expect(readSupabaseConfig("http://localhost:54321", key("anon")).url).toBe(
      "http://localhost:54321",
    );
    expect(() => readSupabaseConfig("https://test.invalid", key("service_role"))).toThrow();
  });

  it("blocks the production Supabase origin in local and preview runtimes", () => {
    const url = "https://mmeqyxtliivvxwzrahtd.supabase.co";
    const vercelProduction = { VERCEL: "1", VERCEL_ENV: "production" };
    expect(() => assertSupabaseEnvironment(url, {}, true)).toThrow(/only in Vercel Production/);
    expect(() => assertSupabaseEnvironment(url, { VERCEL_ENV: "production" }, true)).toThrow();
    expect(() =>
      assertSupabaseEnvironment(url, { VERCEL: "1", VERCEL_ENV: "preview" }, true),
    ).toThrow();
    expect(() => assertSupabaseEnvironment(url + ".", vercelProduction, false)).toThrow();
    expect(() => assertSupabaseEnvironment(url, vercelProduction, true)).not.toThrow();
    expect(() => assertSupabaseEnvironment("http://127.0.0.1:54321", {}, false)).not.toThrow();
  });

  it("names only the missing settings without showing values", () => {
    expect(() =>
      readSupabaseConfig("", "sb_publishable_fixture", ["VITE_SUPABASE_URL", "VITE_KEY"]),
    ).toThrow(/Missing or empty: VITE_SUPABASE_URL\./);
    expect(() =>
      readSupabaseConfig("https://test.invalid", "sb_publishable_fixture", ["U", "K"]),
    ).not.toThrow();
  });
});

describe("direct WhatsApp with no Lovable session or API key", () => {
  beforeEach(() => {
    vi.stubEnv("WHATSAPP_PROVIDER", "meta");
    vi.stubEnv("LOVABLE_API_KEY", "");
    vi.stubEnv("META_WHATSAPP_ACCESS_TOKEN", "fixture");
    vi.stubEnv("META_WHATSAPP_API_VERSION", "v25.0");
    vi.stubEnv("META_WHATSAPP_WABA_ID", "123");
    vi.stubEnv("META_WHATSAPP_PHONE_NUMBER_ID", "456");
    vi.stubEnv("META_WHATSAPP_VERIFY_TOKEN", "fixture-verify");
    vi.stubEnv("META_WHATSAPP_APP_SECRET", "fixture-signing-key");
  });

  it("uses the configured Meta phone and business identifiers", async () => {
    const fetchStub = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    vi.stubGlobal("fetch", fetchStub);
    await waRequest("/messages");
    await waRequest("/message_templates?limit=2");
    expect(fetchStub.mock.calls.map(([url]) => url)).toEqual([
      "https://graph.facebook.com/v25.0/456/messages",
      "https://graph.facebook.com/v25.0/123/message_templates?limit=2",
    ]);
    expect(new Headers(fetchStub.mock.calls[0]?.[1].headers).get("Authorization")).toBe(
      "Bearer fixture",
    );
    expect(() => metaMediaRequest("https://example.invalid/attachment")).toThrow();
  });

  it("validates Meta's challenge and exact signed bytes", () => {
    const url = new URL(
      "https://example.invalid/?hub.mode=subscribe&hub.challenge=42&hub.verify_token=fixture-verify",
    );
    expect(verifyMetaChallenge(url)).toBe("42");
    url.searchParams.set("hub.verify_token", "wrong");
    expect(verifyMetaChallenge(url)).toBeNull();
    const raw = Buffer.from('{"entry":[]}');
    const signature = `sha256=${createHmac("sha256", "fixture-signing-key").update(raw).digest("hex")}`;
    expect(verifyMetaSignature(raw, signature)).toBe(true);
    expect(verifyMetaSignature(Buffer.from(" {} "), signature)).toBe(false);
  });

  it("keeps each matching change and produces stable delivery IDs", () => {
    const change = (phone: string, id: string) => ({
      field: "messages",
      value: { metadata: { phone_number_id: phone }, messages: [{ id }] },
    });
    const payload = {
      entry: [
        { id: "123", changes: [change("456", "a"), change("456", "b"), change("777", "c")] },
        { id: "900", changes: [change("456", "d")] },
        { id: "123", changes: [change("456", "e")] },
      ],
    };
    const deliveries = metaDeliveries(payload);
    expect(deliveries).toHaveLength(3);
    expect(new Set(deliveries.map((item) => item.deliveryId)).size).toBe(3);
    expect(metaDeliveries(payload)).toEqual(deliveries);
  });
});

describe("mailbox connection settings and password binding", () => {
  it("requires an approved endpoint and binds new ciphertext to the verified settings", async () => {
    vi.stubEnv("COMM_MAILBOX_ENCRYPTION_KEY", Buffer.alloc(32, 17).toString("base64url"));
    const settings = {
      imap_host: "imap.gmail.com",
      imap_port: 993,
      smtp_host: "smtp.gmail.com",
      smtp_port: 587,
      username: "example@test.invalid",
    };
    expect(() =>
      validateMailboxHosts("unauthorized.invalid", 993, "smtp.gmail.com", 587),
    ).toThrow();
    expect(() =>
      validateMailboxHosts(settings.imap_host, 993, settings.smtp_host, 587),
    ).not.toThrow();
    const binding = mailboxBinding("org", "employee", settings.username, settings);
    const stored = await encryptMailboxSecret("fixture-password", binding);
    expect(stored).toMatch(/^v3:/);
    expect(await decryptMailboxSecret(stored, binding)).toBe("fixture-password");
    await expect(
      decryptMailboxSecret(
        stored,
        mailboxBinding("other-org", "employee", settings.username, settings),
      ),
    ).rejects.toThrow();
  });
});
