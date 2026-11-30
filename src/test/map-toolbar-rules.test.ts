import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_LAYERS,
  DEFAULT_PRIORITY_FILTERS,
  isMemberLayerVisible,
  isTaskLayerVisible,
  matchesMapPriority,
} from "@/lib/map-layer-rules";
import { GENDER_OPTIONS, genderSelection } from "@/lib/profile-options";

describe("map icon filters", () => {
  it("high only selects the existing high value", () => {
    expect(
      ["low", "normal", "high", "urgent"].filter((p) =>
        matchesMapPriority(p, { high: true, medium: false }),
      ),
    ).toEqual(["high"]);
  });
  it("medium selects the existing normal value without converting priorities", () => {
    expect(
      ["low", "normal", "high", "urgent"].filter((p) =>
        matchesMapPriority(p, { high: false, medium: true }),
      ),
    ).toEqual(["normal"]);
  });
  it("high and medium combine rather than replacing each other", () => {
    expect(
      ["low", "normal", "high", "urgent"].filter((p) =>
        matchesMapPriority(p, { high: true, medium: true }),
      ),
    ).toEqual(["normal", "high"]);
  });
  it("clearing priority filters restores every priority", () => {
    expect(
      ["low", "normal", "high", "urgent"].filter((p) =>
        matchesMapPriority(p, DEFAULT_PRIORITY_FILTERS),
      ),
    ).toHaveLength(4);
  });
  it("site visits and other tasks use independent non-overlapping layers", () => {
    expect(isTaskLayerVisible("site_visit", { ...DEFAULT_MAP_LAYERS, tasks: true })).toBe(false);
    expect(isTaskLayerVisible("manual", { ...DEFAULT_MAP_LAYERS, siteVisits: true })).toBe(false);
    expect(
      ["site_visit", "manual", "on_hold_reminder"].filter((k) =>
        isTaskLayerVisible(k, { ...DEFAULT_MAP_LAYERS, tasks: true, siteVisits: true }),
      ),
    ).toHaveLength(3);
  });
  it("employees do not enable manager markers", () => {
    expect(isMemberLayerVisible("manager", { ...DEFAULT_MAP_LAYERS, employees: true })).toBe(false);
    expect(isMemberLayerVisible("employee", { ...DEFAULT_MAP_LAYERS, employees: true })).toBe(true);
  });
});
describe("profile gender selection", () => {
  it("allows only male and female", () => {
    expect(GENDER_OPTIONS.map((o) => o.value)).toEqual(["male", "female"]);
  });
  it("does not convert legacy or unspecified profile data to another gender", () => {
    expect(genderSelection("other")).toBe("");
    expect(genderSelection(null)).toBe("");
    expect(genderSelection("female")).toBe("female");
  });
});
