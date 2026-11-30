import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_LAYERS,
  DEFAULT_PRIORITY_FILTERS,
  isMemberLayerVisible,
  isTaskLayerVisible,
  matchesMapPriority,
  toggleMapCategory,
  toggleMapPriority,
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

describe("map toolbar category panels", () => {
  it("opens an inactive category by turning its layer on without touching other layers", () => {
    const start = { ...DEFAULT_MAP_LAYERS, tasks: true };
    const r = toggleMapCategory("employees", start, null);
    expect(r).toEqual({ layers: { ...start, employees: true }, openCategory: "employees" });
  });
  it("reopens the panel of an already active layer instead of turning it off", () => {
    const r = toggleMapCategory("territories", DEFAULT_MAP_LAYERS, null);
    expect(r.layers.territories).toBe(true);
    expect(r.openCategory).toBe("territories");
  });
  it("clicking the active icon whose panel is open closes the panel and turns the layer off", () => {
    const layers = { ...DEFAULT_MAP_LAYERS, managers: true, siteVisits: true };
    const r = toggleMapCategory("managers", layers, "managers");
    expect(r).toEqual({ layers: { ...layers, managers: false }, openCategory: null });
  });
  it("switching to another category keeps the previous layer on", () => {
    const layers = { ...DEFAULT_MAP_LAYERS, employees: true };
    const r = toggleMapCategory("tasks", layers, "employees");
    expect(r.layers.employees).toBe(true);
    expect(r.layers.tasks).toBe(true);
    expect(r.openCategory).toBe("tasks");
  });
});

describe("toolbar priority selection", () => {
  it("switching from High to Medium removes High and matches only Normal leads", () => {
    const next = toggleMapPriority("medium", { high: true, medium: false });
    expect(next).toEqual({ high: false, medium: true });
    expect(["high", "normal", "low"].filter((p) => matchesMapPriority(p, next))).toEqual([
      "normal",
    ]);
  });
  it("switching from Medium to High removes Medium and matches only High leads", () => {
    const next = toggleMapPriority("high", { high: false, medium: true });
    expect(next).toEqual({ high: true, medium: false });
    expect(["high", "normal", "low"].filter((p) => matchesMapPriority(p, next))).toEqual(["high"]);
  });
  it("clicking the same priority again clears it", () => {
    expect(toggleMapPriority("high", { high: true, medium: false })).toEqual(
      DEFAULT_PRIORITY_FILTERS,
    );
    expect(toggleMapPriority("medium", { high: false, medium: true })).toEqual(
      DEFAULT_PRIORITY_FILTERS,
    );
  });
});
