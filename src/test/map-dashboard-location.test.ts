import { describe, expect, it } from "vitest";
import type { MapLeadRow } from "@/hooks/use-leads";
import { recentCreatedLeads } from "@/lib/map-lead-search";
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

it("selects only the creator's five newest undeleted leads based on creation time", () => {
  const make = (day: number, creator: string | null, extra = {}) =>
    ({
      id: String(day),
      created_at: `2026-12-${String(day).padStart(2, "0")}T00:00:00Z`,
      updated_at: "2027-01-01T00:00:00Z",
      created_by: creator,
      owner_id: "me",
      deleted_at: null,
      ...extra,
    }) as MapLeadRow;
  const rows = [
    make(1, "me", { updated_at: "2027-02-01T00:00:00Z" }),
    ...[2, 3, 4, 5, 6].map((day) => make(day, "me", { owner_id: "other" })),
    make(7, "other"),
    make(8, null),
    make(9, "me", { deleted_at: "2026-12-10T00:00:00Z" }),
  ];
  expect(recentCreatedLeads(rows, "me").map(({ id }) => id)).toEqual(["6", "5", "4", "3", "2"]);
});
