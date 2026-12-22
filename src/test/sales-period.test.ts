import { describe, expect, it } from "vitest";
import { periodLabel, reportingMonths } from "@/lib/sales-period";

describe("Asia/Dhaka reporting periods", () => {
  it("switches at Dhaka midnight across December and January", () => {
    expect(reportingMonths(new Date("2026-12-31T17:59:59Z"))).toEqual({
      current: "2026-12-01",
      previous: "2026-11-01",
      next: "2027-01-01",
    });
    expect(reportingMonths(new Date("2026-12-31T18:00:00Z"))).toEqual({
      current: "2027-01-01",
      previous: "2026-12-01",
      next: "2027-02-01",
    });
  });
  it("keeps month tabs compact and includes the year in details", () => {
    expect(periodLabel("2026-12-01")).toBe("December");
    expect(periodLabel("2026-12-01", true)).toBe("December 2026");
    expect(periodLabel(null)).toBe("Total Sales");
  });
});
