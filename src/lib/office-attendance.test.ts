import { describe, expect, it } from "vitest";
import { attendanceShiftDate, mapGivenName } from "./office-attendance";

describe("map profile labels", () => {
  it.each([
    ["Abdullah An Nyeem", "Abdullah"],
    ["Maria Jahan", "Maria"],
    ["Md Faruk Hossain", "Faruk"],
    ["Md. Faruk Hossain", "Faruk"],
    ["Mohammed Karim", "Karim"],
    ["Parvej", "Parvej"],
  ])("formats %s as %s", (full_name, expected) => {
    expect(mapGivenName({ full_name })).toBe(expected);
  });
  it("honors preferred names without mutating full names", () => {
    const profile = { full_name: "Abdullah An Nyeem", preferred_display_name: "Nyeem" };
    expect(mapGivenName(profile)).toBe("Nyeem");
    expect(profile.full_name).toBe("Abdullah An Nyeem");
  });
  it("uses the Dhaka calendar day", () => {
    expect(attendanceShiftDate(undefined, new Date("2026-12-29T18:01:00Z"))).toBe("2026-12-30");
  });
});
