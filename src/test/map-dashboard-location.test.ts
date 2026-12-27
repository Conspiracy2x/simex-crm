import { describe, expect, it } from "vitest";
import {
  classifyTrackingFix,
  trackingPermissionHelp,
  trackingPositionOptions,
} from "@/lib/live-location";

const now = 1_800_000_000_000;
const fix = (accuracy: number, age = 0) =>
  ({
    coords: { latitude: 23.8, longitude: 90.4, accuracy },
    timestamp: now - age,
  }) as GeolocationPosition;

describe("live tracking position quality", () => {
  it("uses fresh standard positioning and a bounded precision request", () => {
    expect(trackingPositionOptions(false)).toEqual({
      enableHighAccuracy: false,
      maximumAge: 0,
      timeout: 20_000,
    });
    expect(trackingPositionOptions(true)).toEqual({
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 25_000,
    });
  });
  it("accepts usable approximate fixes and filters out stale or very coarse positions", () => {
    expect(classifyTrackingFix(fix(85), now)).toBe("usable");
    expect(classifyTrackingFix(fix(101), now)).toBe("too_coarse");
    expect(classifyTrackingFix(fix(85, 90_001), now)).toBe("stale");
    expect(classifyTrackingFix(fix(5, -15_001), now)).toBe("stale");
    expect(classifyTrackingFix(fix(NaN), now)).toBe("invalid");
  });
  it("explains browser and OS controls without inferring device settings", () => {
    expect(trackingPermissionHelp("Android", false)).toContain("Chrome → Permissions");
    expect(trackingPermissionHelp("iPhone", false)).toContain("Location Services");
    expect(trackingPermissionHelp("Android", true)).toContain("own tab");
  });
});
