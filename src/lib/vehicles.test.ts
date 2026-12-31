import { describe, expect, it } from "vitest";
import { fleetDate, fleetPeriod, shiftFleetDate, fleetTime } from "./vehicles";

describe("fleet booking dates", () => {
  it("uses the Dhaka date boundary, not the device timezone", () => {
    expect(fleetDate(new Date("2026-12-31T18:01:00Z"))).toBe("2027-01-01");
    expect(shiftFleetDate("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("reserves the full local day across year boundaries", () => {
    const p = fleetPeriod("full_day", "2026-12-31", "10:00", "2027-01-02", "17:00");
    expect(p.starts_at).toBe("2026-12-31T00:00:00+06:00");
    expect(p.ends_at).toBe("2027-01-01T00:00:00+06:00");
    expect(Date.parse(p.ends_at) - Date.parse(p.starts_at)).toBe(86400000);
  });
  it("preserves hourly and multi-day return times", () => {
    expect(fleetPeriod("hourly", "2026-12-31", "10:00", "2027-01-02", "11:15").ends_at).toBe(
      "2026-12-31T11:15:00+06:00",
    );
    expect(fleetPeriod("multi_day", "2026-12-31", "10:00", "2027-01-02", "11:15").ends_at).toBe(
      "2027-01-02T11:15:00+06:00",
    );
    expect(fleetTime("2026-12-31T17:15:00+06:00")).toMatch(/5:15\s*pm/i);
  });
});
