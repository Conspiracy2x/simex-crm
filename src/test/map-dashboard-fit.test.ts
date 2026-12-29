import { describe, expect, it } from "vitest";
import { nextDashboardFit, type DashboardFit } from "@/hooks/use-map-dashboard-fit";

const inline = (taskLimit: number): DashboardFit => ({ taskLimit, compactAt: null });

describe("map dashboard available height", () => {
  it("reduces task previews rather than clipping cards", () => {
    expect(nextDashboardFit(inline(5), 640, 320, 900)).toEqual(inline(4));
    expect(nextDashboardFit(inline(1), 640, 320, 650)).toEqual(inline(0));
    expect(nextDashboardFit(inline(0), 640, 320, 620)).toEqual(inline(0));
  });
  it("restores previews when space is available and caps them at five", () => {
    expect(nextDashboardFit(inline(1), 900, 320, 650)).toEqual(inline(2));
    const max = inline(5);
    expect(nextDashboardFit(max, 1200, 320, 650)).toBe(max);
  });
  it("tries compact density before hiding inline widgets on a large viewport", () => {
    const dense = nextDashboardFit(inline(0), 900, 368, 920);
    expect(dense.denseAt).toEqual({ height: 900, width: 368, comfortableHeight: 920 });
    expect(dense.compactAt).toBeNull();
    expect(nextDashboardFit(dense, 1100, 368, 700)).toEqual(inline(0));
  });
  it("retries comfortable density after content shrinks substantially", () => {
    const dense = nextDashboardFit(inline(0), 900, 368, 920);
    expect(nextDashboardFit(dense, 900, 368, 600)).toEqual(inline(0));
  });
  it("uses drawers if summary-only cannot fit and does not oscillate", () => {
    const compact = nextDashboardFit(inline(0), 300, 320, 480);
    expect(compact.compactAt).toEqual({ height: 300, width: 320 });
    expect(nextDashboardFit(compact, 300, 320, 80)).toBe(compact);
    expect(nextDashboardFit(compact, 640, 320, 80)).toEqual(inline(0));
  });
  it("does not change the existing mobile drawer layout", () => {
    const fit = inline(2);
    expect(nextDashboardFit(fit, 0, 0, 0)).toBe(fit);
  });
});
