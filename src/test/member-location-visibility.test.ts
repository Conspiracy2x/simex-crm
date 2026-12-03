import { describe, expect, it } from "vitest";
import {
  isMemberLocationVisible,
  MEMBER_LOCATION_MAX_AGE_MS,
} from "@/lib/member-location-visibility";

describe("member map location expiry", () => {
  const now = Date.parse("2026-11-28T12:00:00Z");
  it("keeps a marker updated less than 12 hours ago", () => {
    expect(isMemberLocationVisible("2026-11-28T00:00:00.001Z", now)).toBe(true);
  });
  it("hides a marker once 12 hours have passed", () => {
    expect(MEMBER_LOCATION_MAX_AGE_MS).toBe(43_200_000);
    expect(isMemberLocationVisible("2026-11-28T00:00:00Z", now)).toBe(false);
    expect(isMemberLocationVisible("2026-11-27T23:59:59Z", now)).toBe(false);
  });
  it("filters markers without modifying member accounts or historical rows", () => {
    const rows = [
      { user_id: "old-member", recorded_at: "2026-11-27T00:00:00Z" },
      { user_id: "fresh-member", recorded_at: "2026-11-28T11:00:00Z" },
    ];
    const original = structuredClone(rows);
    const visible = rows.filter((l) => isMemberLocationVisible(l.recorded_at, now));
    expect(visible.map((l) => l.user_id)).toEqual(["fresh-member"]);
    expect(rows).toEqual(original);
  });
  it("hides malformed timestamps rather than displaying unknown-age markers", () => {
    expect(isMemberLocationVisible("invalid", now)).toBe(false);
  });
});
