import { describe, expect, it } from "vitest";
import { visitRecency } from "@/lib/map-workspace";

describe("last visit labels", () => {
  const dhakaMidnight = Date.parse("2026-12-27T18:00:00Z");
  it("uses the Bangladesh calendar instead of elapsed 24-hour periods", () => {
    expect(visitRecency("2026-12-27T17:59:59Z", dhakaMidnight)).toBe("Yesterday");
    expect(visitRecency("2026-12-27T18:00:00Z", dhakaMidnight)).toBe("Today");
  });
  it("shows days, months, and empty history", () => {
    expect(visitRecency("2026-12-24T20:00:00Z", dhakaMidnight)).toBe("3 days ago");
    expect(visitRecency("2026-11-26T18:00:00Z", dhakaMidnight)).toBe("1 month ago");
    expect(visitRecency(undefined, dhakaMidnight)).toBe("Never visited");
  });
});
