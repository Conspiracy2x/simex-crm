import { describe, expect, it } from "vitest";
import {
  passwordRecoveryDestination,
  passwordValidation,
  readPasswordRedirect,
  shouldInitializeAppSession,
} from "@/lib/password-recovery";

describe("password recovery", () => {
  it("accepts an explicit legacy recovery redirect with both credentials", () => {
    expect(
      readPasswordRedirect("", "#type=recovery&access_token=test&refresh_token=fixture"),
    ).toEqual({ kind: "legacy", access_token: "test", refresh_token: "fixture" });
  });

  it("rejects invalid callbacks rather than reusing an unrelated session", () => {
    expect(readPasswordRedirect("", "")).toEqual({ kind: "clean" });
    for (const hash of [
      "#type=recovery",
      "#type=signup&access_token=test&refresh_token=fixture",
      "#type=recovery&access_token=test",
      "#error_code=otp_expired",
    ])
      expect(readPasswordRedirect("", hash)).toEqual({ kind: "invalid" });
    expect(readPasswordRedirect("?error=expired", "#type=recovery")).toEqual({ kind: "invalid" });
    expect(readPasswordRedirect("?code=from-another-flow", "")).toEqual({ kind: "code" });
  });

  it("enforces length and matching confirmation", () => {
    expect(passwordValidation("short", "short")).toBe("Use 8 to 72 characters.");
    expect(passwordValidation("a".repeat(73), "a".repeat(73))).toBe("Use 8 to 72 characters.");
    expect(passwordValidation("fixture-1", "fixture-2")).toBe("The passwords do not match.");
    expect(passwordValidation("fixture-1", "fixture-1")).toBeNull();
  });
});

describe("recovery takes priority over app session initialization", () => {
  const origin = "https://crm.example.test";

  it.each(["/", "/auth", "/map"])("moves a recovery callback away from %s", (path) => {
    const fragment = "#type=recovery&access_token=fixture&refresh_token=test";
    const location = new URL(origin + path + fragment);
    expect(passwordRecoveryDestination(location)).toBe("/reset-password" + fragment);
    expect(
      shouldInitializeAppSession(location, { type: "recovery", access_token: "fixture" }),
    ).toBe(false);
  });

  it("keeps the branded callback and prohibits app sign-in on the reset route", () => {
    const hash = "#type=recovery&token_hash=fixture";
    expect(passwordRecoveryDestination(new URL(origin + "/" + hash))).toBe("/auth-callback" + hash);
    expect(passwordRecoveryDestination(new URL(origin + "/auth-callback" + hash))).toBeNull();
    expect(
      shouldInitializeAppSession(new URL(origin + "/reset-password"), { access_token: "fixture" }),
    ).toBe(false);
  });

  it("does not forward unrelated verification links, arbitrary redirect URLs, or a PKCE code", () => {
    const normal = new URL(origin + "/pending#type=signup&access_token=fixture");
    expect(passwordRecoveryDestination(normal)).toBeNull();
    expect(shouldInitializeAppSession(normal, { type: "signup", access_token: "fixture" })).toBe(
      true,
    );
    expect(
      passwordRecoveryDestination(
        new URL(origin + "/?type=recovery&code=fixture&next=https://elsewhere.test"),
      ),
    ).toBe("/reset-password#error_code=invalid_recovery_code");
  });
});
