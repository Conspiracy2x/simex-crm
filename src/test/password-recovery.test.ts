import { describe, expect, it } from "vitest";
import { passwordValidation, readPasswordRedirect } from "@/lib/password-recovery";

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
