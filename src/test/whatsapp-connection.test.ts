// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveWhatsAppConnection } from "@/lib/comm/whatsapp-connection.server";

const fixtures = vi.hoisted(() => ({
  byPhone: vi.fn(),
  byAddress: vi.fn(),
  finish: vi.fn(),
  encrypt: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        filter: () => query,
        overrideTypes: fixtures.byPhone,
        maybeSingle: fixtures.byAddress,
      };
      return query;
    },
    rpc: fixtures.rpc,
  },
}));

vi.mock("@/lib/comm/whatsapp-signup.server", () => ({
  authorizeWhatsAppSignup: async () => ({
    account: { token: "raw-fixture-token", phone: "345", waba: "123", embedded: true },
    address: "8801700000034",
    phone: { verified_name: "SIMEX" },
    coexistence: false,
    expiresAt: "2027-02-01T00:00:00.000Z",
  }),
  finishWhatsAppProviderSetup: fixtures.finish,
  requestCoexistenceSync: vi.fn(),
  WhatsAppSignupError: class extends Error {},
}));

vi.mock("@/lib/comm/employee-whatsapp.server", () => ({
  encryptEmployeeWhatsApp: fixtures.encrypt,
}));

const connect = () =>
  saveWhatsAppConnection(
    { code: "fixture-code", wabas: ["123"] },
    { appId: "8000", configId: "9000", version: "v26.0" },
    "simex-organization",
    "employee",
  );

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.byPhone.mockResolvedValue({ data: [], error: null });
  fixtures.byAddress.mockResolvedValue({ data: null, error: null });
  fixtures.encrypt.mockResolvedValue("v3:ciphertext-fixture");
  fixtures.rpc.mockResolvedValue({ data: "account-id", error: null });
});

describe("employee WhatsApp connection persistence", () => {
  it.each([
    { organization_id: "simex-organization", owner_id: "other-employee", employee_managed: true },
    { organization_id: "other-organization", owner_id: "employee", employee_managed: true },
  ])(
    "rejects an occupied provider identity before registration, subscription or saving",
    async (row) => {
      fixtures.byPhone.mockResolvedValue({ data: [row], error: null });
      await expect(connect()).rejects.toThrow("already assigned");
      expect(fixtures.finish).not.toHaveBeenCalled();
      expect(fixtures.rpc).not.toHaveBeenCalled();
    },
  );

  it("does not mutate an existing office connection when a provider check fails", async () => {
    fixtures.finish.mockRejectedValue(new Error("Provider not ready"));
    await expect(connect()).rejects.toThrow("Provider not ready");
    expect(fixtures.encrypt).not.toHaveBeenCalled();
    expect(fixtures.rpc).not.toHaveBeenCalled();
  });

  it("passes the verified account and only its bound ciphertext to the existing atomic switch RPC", async () => {
    await expect(connect()).resolves.toEqual({
      id: "account-id",
      info: "Office WhatsApp connected.",
    });
    expect(fixtures.encrypt).toHaveBeenCalledExactlyOnceWith(
      "raw-fixture-token",
      expect.objectContaining({
        owner: "employee",
        organization: "simex-organization",
        phone: "345",
        waba: "123",
      }),
    );
    expect(fixtures.rpc).toHaveBeenCalledExactlyOnceWith("comm_switch_account", {
      _actor: "employee",
      _channel: "whatsapp",
      _display_name: "SIMEX",
      _address: "8801700000034",
      _ciphertext: "v3:ciphertext-fixture",
      _settings: expect.objectContaining({
        phone_number_id: "345",
        waba_id: "123",
        connection_method: "embedded_signup",
        token_expires_at: "2027-02-01T00:00:00.000Z",
      }),
    });
    expect(JSON.stringify(fixtures.rpc.mock.calls)).not.toContain("raw-fixture-token");
  });
});
