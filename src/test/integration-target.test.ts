import { describe, expect, it } from "vitest";
import { requireLocalSupabase } from "../../tests/integration/local-target";

describe("mutating integration suite guard", () => {
  it("accepts a loopback fixture", () => {
    expect(requireLocalSupabase("http://127.0.0.1:54321")).toBe("http://127.0.0.1:54321");
  });

  it("refuses production and other hosted URLs", () => {
    expect(() => requireLocalSupabase("https://mmeqyxtliivvxwzrahtd.supabase.co")).toThrow(
      "loopback",
    );
    expect(() => requireLocalSupabase("https://another.supabase.co")).toThrow("loopback");
    expect(() => requireLocalSupabase(undefined)).toThrow("disposable");
  });
});
