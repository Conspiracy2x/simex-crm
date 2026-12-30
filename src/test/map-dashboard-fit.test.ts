import { describe, expect, it } from "vitest";
import { chooseDashboardFit } from "@/hooks/use-map-dashboard-fit";

describe("adaptive map dashboard", () => {
  const measure = (scale: number, rows: number) => 450 + scale * 130 + rows * 48;
  it("fits the actual available height and targets 94% when possible", () => {
    for (const height of [642, 774, 954, 1314]) {
      const fit = chooseDashboardFit(height, measure);
      expect(fit.compact).toBe(false);
      expect(fit.taskLimit).toBeGreaterThan(0);
      expect(measure(fit.scale, fit.taskLimit)).toBeLessThanOrEqual(height);
      expect(measure(fit.scale, fit.taskLimit) / height).toBeGreaterThan(0.9);
    }
  });
  it("expands when data shrinks without retaining a stale dense state", () => {
    const crowded = chooseDashboardFit(900, measure);
    const sparse = chooseDashboardFit(900, (scale, rows) => measure(scale, rows) - 200);
    expect(sparse.scale).toBeGreaterThan(crowded.scale);
  });
  it("keeps summaries or uses drawers when the full dashboard cannot fit", () => {
    expect(chooseDashboardFit(475, measure)).toEqual({ scale: 0, taskLimit: 0, compact: false });
    expect(chooseDashboardFit(300, measure).compact).toBe(true);
  });
});
