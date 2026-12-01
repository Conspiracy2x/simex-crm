import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/comm/crypto.server";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe("mailbox password storage", () => {
  it("stores and reads a password without the separate credentials key", async () => {
    delete process.env["COMM_CREDENTIALS_KEY"];
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "test-service-key-for-encryption-only";
    const stored = await encryptSecret("mail-pass");
    expect(stored.startsWith("v2:")).toBe(true);
    expect(stored).not.toContain("mail-pass");
    expect(await decryptSecret(stored)).toBe("mail-pass");
  });

  it("cannot read a stored password with a different server key", async () => {
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "first-service-key-for-encryption";
    const stored = await encryptSecret("mail-pass");
    process.env["SUPABASE_SERVICE_ROLE_KEY"] = "other-service-key-for-encryption";
    await expect(decryptSecret(stored)).rejects.toThrow();
  });
});
