import { describe, expect, it } from "vitest";
import {
  analyzeTravel,
  distanceMeters,
  inTrackingHours,
  type Point,
  type TrackingSettings,
} from "@/lib/customer-workflows";

describe("company tracking schedule", () => {
  const defaults: TrackingSettings = {
    working_days: [1],
    starts_at: "09:00",
    ends_at: "18:00:00",
    moving_seconds: 30,
    stationary_seconds: 180,
    idle_seconds: 300,
    stop_minutes: 5,
    customer_radius_m: 100,
  };
  it("uses Dhaka days and exact inclusive start/exclusive end", () => {
    expect(inTrackingHours(defaults, new Date("2026-12-21T02:59:59Z"))).toBe(false);
    expect(inTrackingHours(defaults, new Date("2026-12-21T03:00:00Z"))).toBe(true);
    expect(inTrackingHours(defaults, new Date("2026-12-21T12:00:00Z"))).toBe(false);
    expect(inTrackingHours(defaults, new Date("2026-12-22T03:00:00Z"))).toBe(false);
  });
  it("attributes an overnight shift to the day it started", () => {
    const overnight = { ...defaults, starts_at: "22:00:00", ends_at: "06:00:00" };
    expect(inTrackingHours(overnight, new Date("2026-12-21T19:00:00Z"))).toBe(true);
    expect(inTrackingHours(overnight, new Date("2026-12-22T00:00:00Z"))).toBe(false);
  });
});
describe("travel reconstruction", () => {
  const point = (minute: number, latitude: number, longitude: number): Point => ({
    latitude,
    longitude,
    accuracy_m: 10,
    recorded_at: new Date(Date.UTC(2026, 11, 21, 8, minute)).toISOString(),
  });
  it("keeps GPS gaps disconnected and excludes impossible jumps from totals", () => {
    const a = point(0, 23.7, 90.4),
      b = point(5, 23.7, 90.4),
      c = point(26, 23.75, 90.42),
      d = point(27, 40, 120);
    const travel = analyzeTravel([a, b, c, d], 5, 20);
    expect(travel.segments).toHaveLength(3);
    expect(travel.stops.map((s) => s.minutes)).toEqual([5]);
    expect(travel.distance).toBe(0);
    expect(distanceMeters(a, c)).toBeGreaterThan(5000);
  });
  it("removes GPS jitter, retains gradual travel, and does not bridge invalid readings", () => {
    const start = point(0, 23.7, 90.4);
    const jitter = point(1, 23.7001, 90.4);
    const slow = point(2, 23.7002, 90.4);
    const moved = point(3, 23.7004, 90.4);
    const invalid = point(4, 91, 90.4);
    const next = point(5, 23.71, 90.4);
    const travel = analyzeTravel([start, jitter, slow, moved, invalid, next], 5, 20);
    expect(travel.routeSegments).toEqual([[start, moved], [next]]);
    expect(travel.distance).toBeCloseTo(distanceMeters(start, moved));
  });
  it("ends a stop at the last stationary fix and respects persisted gaps", () => {
    const start = point(0, 23.7, 90.4);
    const lastStationary = point(5, 23.7, 90.4);
    const moved = point(7, 23.71, 90.4);
    const resumed = { ...point(8, 23.72, 90.4), tracking_gap_before: true };
    const travel = analyzeTravel([start, lastStationary, moved, resumed], 5, 20);
    expect(travel.stops.map(({ endedAt, minutes }) => [endedAt, minutes])).toEqual([
      [lastStationary.recorded_at, 5],
    ]);
    expect(travel.segments).toEqual([[start, lastStationary, moved], [resumed]]);
    expect(travel.distance).toBeCloseTo(distanceMeters(lastStationary, moved));
  });
});
