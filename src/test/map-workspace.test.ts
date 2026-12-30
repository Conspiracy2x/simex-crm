import { describe, expect, it } from "vitest";
import { showVisitLabel, visitRecency } from "@/lib/map-workspace";

describe("last visit labels", () => {
  const dhakaMidnight = Date.parse("2026-12-27T18:00:00Z");
  it("uses the Bangladesh calendar instead of elapsed 24-hour periods", () => {
    expect(visitRecency("2026-12-27T17:59:59Z", dhakaMidnight)).toBe("Yesterday");
    expect(visitRecency("2026-12-27T18:00:00Z", dhakaMidnight)).toBe("Today");
  });
  it("keeps confirmed visit labels visible beyond 72 hours, including older history", () => {
    const when = "2026-12-27T17:59:59Z",
      at = Date.parse(when);
    expect(showVisitLabel(when, at + 72 * 3600000 - 1)).toBe(true);
    expect(showVisitLabel(when, at + 72 * 3600000)).toBe(true);
    expect(showVisitLabel(when, at + 60 * 86400000)).toBe(true);
    expect(showVisitLabel(when, at - 1)).toBe(false);
    expect(showVisitLabel(undefined, at)).toBe(false);
    expect(showVisitLabel("invalid", at)).toBe(false);
    expect(visitRecency(when, at + 15 * 86400000)).toBe("15 days ago");
    expect(visitRecency(when, at + 60 * 86400000)).toBe("2 months ago");
  });
  it("shows days, months, and empty history", () => {
    expect(visitRecency("2026-12-24T20:00:00Z", dhakaMidnight)).toBe("3 days ago");
    expect(visitRecency("2026-11-26T18:00:00Z", dhakaMidnight)).toBe("1 month ago");
    expect(visitRecency(undefined, dhakaMidnight)).toBe("Never visited");
  });
});
