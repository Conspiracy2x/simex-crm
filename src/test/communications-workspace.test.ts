// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { metaDeliveries, metaRequest } from "@/lib/comm/meta-whatsapp.server";
import { isScheduledSyncAuthorized } from "@/lib/comm/workspace-sync.server";

afterEach(() => vi.unstubAllEnvs());

describe("configured company WhatsApp numbers", () => {
  it("routes the selected business number while keeping inbound identities separate", () => {
    vi.stubEnv("META_WHATSAPP_PHONE_NUMBER_ID", "1234");
    vi.stubEnv("META_WHATSAPP_ADDITIONAL_PHONE_IDS", "5678");
    vi.stubEnv("META_WHATSAPP_WABA_ID", "512");
    vi.stubEnv("META_WHATSAPP_API_VERSION", "v26.0");
    vi.stubEnv("META_WHATSAPP_ACCESS_TOKEN", "local-fixture");
    expect(metaRequest("/messages", "5678").url).toBe(
      "https://graph.facebook.com/v26.0/5678/messages",
    );
    expect(metaRequest("/message_templates", "5678").url).toBe(
      "https://graph.facebook.com/v26.0/512/message_templates",
    );
    expect(() => metaRequest("/messages", "900")).toThrow("not configured");
    const include = (id: string) => ({
      field: "messages",
      value: { metadata: { phone_number_id: id } },
    });
    const events = metaDeliveries({
      entry: [{ id: "512", changes: [include("1234"), include("5678"), include("900")] }],
    });
    expect(events).toHaveLength(2);
    expect(
      events.map((event) => event.payload.entry[0]?.changes[0]?.value.metadata.phone_number_id),
    ).toEqual(["1234", "5678"]);
    expect(events[0]?.deliveryId).not.toBe(events[1]?.deliveryId);
  });
});

it("rejects unset, weak and incorrect scheduled sync credentials", () => {
  const fixture = "a".repeat(32);
  expect(isScheduledSyncAuthorized(null, undefined)).toBe(false);
  expect(isScheduledSyncAuthorized("Bearer weak", "weak")).toBe(false);
  expect(isScheduledSyncAuthorized("Bearer wrong", fixture)).toBe(false);
  expect(isScheduledSyncAuthorized(`Bearer ${fixture}`, fixture)).toBe(true);
});

describe("employee office Meta authorization", () => {
  it("uses the employee token, verifies the business phone, and checks subscription to the CRM app", async () => {
    vi.stubEnv("META_WHATSAPP_APP_ID", "8000");
    vi.stubEnv("META_WHATSAPP_API_VERSION", "v26.0");
    vi.stubEnv("META_WHATSAPP_APP_SECRET", "fixture-app-secret");
    vi.stubEnv("META_WHATSAPP_VERIFY_TOKEN", "fixture-verify-token");
    vi.stubEnv("WHATSAPP_PROVIDER", "lovable");
    const account = { phone: "34", waba: "56", token: "employee-token-only-for-fixture" };
    const requests: { url: string; method: string | undefined; bearer: string | null }[] = [];
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({
        url,
        method: init?.method,
        bearer: new Headers(init?.headers).get("authorization"),
      });
      const resource = new URL(url).pathname;
      if (resource.endsWith("/34"))
        return Response.json({
          id: "34",
          display_phone_number: "+880 1700 000034",
          verified_name: "Office",
        });
      if (resource.endsWith("/phone_numbers")) return Response.json({ data: [{ id: "34" }] });
      if (init?.method === "POST") return Response.json({ success: true });
      return Response.json({ data: [{ whatsapp_business_api_data: { id: "8000" } }] });
    });
    vi.stubGlobal("fetch", fetch);
    try {
      const { verifyEmployeeWhatsApp } = await import("@/lib/comm/employee-whatsapp.server");
      await expect(verifyEmployeeWhatsApp(account)).resolves.toEqual({
        name: "Office",
        address: "8801700000034",
      });
      expect(requests).toHaveLength(4);
      expect(
        requests.every(
          (request) =>
            request.bearer === `Bearer ${account.token}` &&
            request.url.startsWith("https://graph.facebook.com/"),
        ),
      ).toBe(true);
      expect(
        requests
          .filter((request) => request.method === "POST")
          .map((request) => new URL(request.url).pathname),
      ).toEqual(["/v26.0/56/subscribed_apps"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps WABA and phone identities on signed multi-account deliveries", () => {
    const entry = (waba: string, phone: string) => ({
      id: waba,
      changes: [
        {
          field: "smb_message_echoes",
          value: { metadata: { phone_number_id: phone }, message_echoes: [] },
        },
      ],
    });
    expect(
      metaDeliveries({ entry: [entry("123", "345"), entry("200", "346")] }, true).map(
        ({ payload }) => [
          payload.entry[0]?.id,
          payload.entry[0]?.changes[0]?.value.metadata.phone_number_id,
        ],
      ),
    ).toEqual([
      ["123", "345"],
      ["200", "346"],
    ]);
  });
});
