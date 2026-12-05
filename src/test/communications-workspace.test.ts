// @vitest-environment node
import { isSchedulerHeartbeatStale } from "@/lib/comm/rules";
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

it("flags a scheduler heartbeat after 15 minutes without a run", () => {
  const finishedAt = "2026-12-05T01:00:00.000Z";
  const fifteenMinutesLater = Date.parse("2026-12-05T01:15:00.000Z");
  expect(isSchedulerHeartbeatStale(finishedAt, fifteenMinutesLater - 1)).toBe(false);
  expect(isSchedulerHeartbeatStale(finishedAt, fifteenMinutesLater)).toBe(true);
  expect(isSchedulerHeartbeatStale("invalid", fifteenMinutesLater)).toBe(true);
});
