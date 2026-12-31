import { describe, expect, it } from "vitest";
import { historyDateBounds, visitDuration } from "@/lib/activity-history";

describe("activity history", () => {
  it("uses inclusive Dhaka calendar days and an exclusive next-day boundary", () => {
    expect(historyDateBounds("2026-12-31", "2026-12-31")).toEqual({
      start: "2026-12-30T18:00:00.000Z",
      end: "2026-12-31T18:00:00.000Z",
      invalid: false,
    });
  });
  it("supports open-ended and invalid date ranges", () => {
    expect(historyDateBounds("", "")).toEqual({ start: null, end: null, invalid: false });
    expect(historyDateBounds("2026-12-31", "2026-12-30").invalid).toBe(true);
    expect(historyDateBounds("", "2027-01-01").end).toBe("2027-01-01T18:00:00.000Z");
  });
  it("does not invent a visit duration when departure is unknown or invalid", () => {
    expect(visitDuration("2026-12-31T02:00:00Z", null)).toBe("Not recorded");
    expect(visitDuration("2026-12-31T02:00:00Z", "2026-12-31T01:00:00Z")).toBe("Not recorded");
    expect(visitDuration("2026-12-31T02:00:00Z", "2026-12-31T03:10:00Z")).toBe("1h 10m");
    expect(visitDuration("2026-12-31T02:00:00Z", "2026-12-31T02:05:00Z")).toBe("5 min");
  });
});
