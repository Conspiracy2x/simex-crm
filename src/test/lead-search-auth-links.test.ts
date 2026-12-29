import { describe, expect, it } from "vitest";
import { findMapLeadMatches } from "@/lib/map-lead-search";
import { authEmailRedirect, retryAfterTime } from "@/lib/auth-email-redirect";
import type { MapLeadRow } from "@/hooks/use-leads";

describe("map lead search ranking", () => {
  const lead = (id: string, company_name: string, fields = {}) =>
    ({
      id,
      company_name,
      name: "Sales contact",
      lead_number: 7,
      updated_at: "2026-12-24T00:00:00Z",
      ...fields,
    }) as MapLeadRow;
  const exact = lead("one", "Bashundhara");
  const partial = lead("two", "Bashundhara North", {
    phone: "+880 1755-111222",
    email: "contact@example.test",
    address: "Plot 22, Dhaka",
    company_category_id: "c",
    latitude: null,
  });
  const categories = new Map([["c", { name: "Construction" }]]);
  it("ranks exact matches first and deduplicates across all authorized map rows", () => {
    const deleted = lead("deleted", "Bashundhara", { deleted_at: "2026-12-24" });
    expect(
      findMapLeadMatches([partial, exact, partial, deleted], categories, " BaShUnDhArA  "),
    ).toEqual([exact, partial]);
  });
  it.each([
    "bashundhara   north",
    "BAshun construction",
    "1755111222",
    "contact@example",
    "dhaka",
    "construction",
    "l-00007",
    "two",
  ])("finds an unmapped lead through %s", (query) => {
    expect(findMapLeadMatches([partial], categories, query)).toEqual([partial]);
  });
});

describe("auth email URLs and retry timing", () => {
  const project = "https://mmeqyxtliivvxwzrahtd.supabase.co";
  it("pins production verification and recovery to the official domain", () => {
    expect(authEmailRedirect("/pending", "https://simex-crm-tash24.vercel.app", project)).toBe(
      "https://simex-crm.vercel.app/pending",
    );
    expect(authEmailRedirect("/reset-password", "https://preview-build.vercel.app", project)).toBe(
      "https://simex-crm.vercel.app/reset-password",
    );
  });
  it("rejects external destinations and untrusted preview origins", () => {
    expect(() =>
      authEmailRedirect("//evil.invalid" as "/pending", "https://example.test", project),
    ).toThrow();
    expect(
      authEmailRedirect("/auth-callback", "https://preview.invalid", "https://proxy.invalid"),
    ).toBe("https://simex-crm.vercel.app/auth-callback");
  });
  it("preserves isolated origins and only uses a supplied retry header", () => {
    expect(authEmailRedirect("/pending", "http://localhost:3000", "http://127.0.0.1:54321")).toBe(
      "http://localhost:3000/pending",
    );
    expect(retryAfterTime("20", 1000)).toBe(21000);
    expect(retryAfterTime(null, 1000)).toBeNull();
    expect(retryAfterTime("garbage", 1000)).toBeNull();
  });
});
