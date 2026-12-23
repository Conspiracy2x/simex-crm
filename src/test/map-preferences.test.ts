import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MAP_PREFERENCES,
  mapPreferenceKey,
  readMapPreferences,
  saveMapPreferences,
  scopeMapFilters,
} from "@/lib/map-preferences";
import { latestMemberPositions } from "@/lib/member-location-visibility";

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => items.set(key, value)),
    removeItem: vi.fn((key: string) => items.delete(key)),
  };
}

describe("map preferences", () => {
  it("restores existing choices per account and writes only changed values", () => {
    const storage = memoryStorage();
    const key = mapPreferenceKey("org", "person-1");
    const other = mapPreferenceKey("org", "person-2");
    const prefs = {
      ...DEFAULT_MAP_PREFERENCES,
      layers: { ...DEFAULT_MAP_PREFERENCES.layers, employees: false, leads: false },
      style: "hot" as const,
      filtersOpen: true,
      mobileControlsOpen: true,
      filters: { categories: ["uncategorized"], ownerIds: ["person-1"], teamIds: ["team"] },
    };
    saveMapPreferences(storage, key, prefs);
    saveMapPreferences(storage, key, prefs);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(readMapPreferences(storage, key)).toEqual(prefs);
    expect(readMapPreferences(storage, other)).toBe(DEFAULT_MAP_PREFERENCES);
    saveMapPreferences(storage, key, DEFAULT_MAP_PREFERENCES);
    expect(storage.removeItem).toHaveBeenCalledWith(key);
    expect(readMapPreferences(storage, key)).toBe(DEFAULT_MAP_PREFERENCES);
  });

  it("ignores invalid preferences, unknown versions, and unavailable storage", () => {
    const storage = memoryStorage();
    storage.setItem("key", "invalid json");
    expect(readMapPreferences(storage, "key")).toBe(DEFAULT_MAP_PREFERENCES);
    storage.setItem("key", JSON.stringify({ version: 2, style: "hot" }));
    expect(readMapPreferences(storage, "key")).toBe(DEFAULT_MAP_PREFERENCES);
    storage.setItem(
      "key",
      JSON.stringify({
        version: 1,
        style: "invalid",
        layers: { employees: "false", leads: false, gps: [23.8, 90.4] },
        filtersOpen: "true",
        travel: { employee: "person-1" },
        filters: { categories: [1, "uncategorized", "uncategorized", "23.8,90.4"], q: "customer" },
      }),
    );
    expect(readMapPreferences(storage, "key")).toEqual({
      ...DEFAULT_MAP_PREFERENCES,
      layers: { ...DEFAULT_MAP_PREFERENCES.layers, leads: false },
      filters: { categories: ["uncategorized"], ownerIds: [], teamIds: [] },
    });
    storage.getItem = () => {
      throw new Error("disabled");
    };
    expect(readMapPreferences(storage, "key")).toBe(DEFAULT_MAP_PREFERENCES);
    expect(() => saveMapPreferences(storage, "key", DEFAULT_MAP_PREFERENCES)).not.toThrow();
  });

  it("ignores unavailable selections without losing saved options on scope refresh", () => {
    const filters = { categories: ["steel", "archived"], ownerIds: ["owner"], teamIds: ["team"] };
    const categories = new Set(["steel", "new"]);
    expect(
      scopeMapFilters(filters, { categories, ownerIds: new Set(), teamIds: new Set() }),
    ).toEqual({ categories: ["steel"], ownerIds: [], teamIds: [] });
    expect(
      scopeMapFilters(filters, {
        categories,
        ownerIds: new Set(["owner"]),
        teamIds: new Set(["team"]),
      }),
    ).toEqual({ categories: ["steel"], ownerIds: ["owner"], teamIds: ["team"] });
    expect(filters.categories).toEqual(["steel", "archived"]);
  });
});

describe("live marker fixes", () => {
  it("keeps only the latest valid fix per employee regardless of response order", () => {
    const now = Date.parse("2026-12-23T06:00:00Z");
    const current = {
      user_id: "a",
      recorded_at: "2026-12-23T05:58:00Z",
      latitude: 23.8,
      longitude: 90.4,
    };
    const previous = { ...current, recorded_at: "2026-12-23T05:20:00Z" };
    const manager = { ...current, user_id: "b" };
    expect(
      latestMemberPositions(
        [
          previous,
          current,
          manager,
          previous,
          { ...current, latitude: 91, recorded_at: "2026-12-23T05:59:00Z" },
          { ...current, user_id: "c", recorded_at: "2026-12-22T18:00:00Z" },
          { ...current, user_id: "d", recorded_at: "2026-12-23T06:05:00Z" },
        ],
        now,
      ),
    ).toEqual([current, manager]);
  });
});
