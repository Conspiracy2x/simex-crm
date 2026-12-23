import { describe, expect, it } from "vitest";
import { nextDhakaMidnight, taskCompletionPercentage } from "@/lib/daily-task-progress";
import {
  mapPreferenceKey,
  readMapPreferences,
  saveMapPreferences,
  DEFAULT_MAP_PREFERENCES,
} from "@/lib/map-preferences";

describe("daily task progress", () => {
  it.each([
    [0, 2, 0],
    [1, 2, 50],
    [2, 2, 100],
    [3, 5, 60],
    [1, 3, 33],
    [0, 0, 0],
  ])("reports %s completed out of %s as %s percent", (completed, total, percent) => {
    expect(taskCompletionPercentage({ completed, total })).toBe(percent);
  });
  it.each([
    ["2026-12-31T17:59:59.999Z", "2026-12-31T18:00:00Z"],
    ["2026-12-31T18:00:00Z", "2027-01-01T18:00:00Z"],
    ["2028-02-28T19:00:00Z", "2028-02-29T18:00:00Z"],
  ])("finds the next Asia/Dhaka midnight from %s", (now, expected) => {
    expect(nextDhakaMidnight(new Date(now))).toBe(Date.parse(expected));
  });
  it("stores only scope for the signed-in map preference key", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    const key = mapPreferenceKey("org", "manager");
    saveMapPreferences(storage, key, { ...DEFAULT_MAP_PREFERENCES, taskScope: "managed" });
    expect(readMapPreferences(storage, key).taskScope).toBe("managed");
    expect(readMapPreferences(storage, mapPreferenceKey("org", "other")).taskScope).toBeUndefined();
    expect(Object.keys(JSON.parse(values.get(key)!)).filter((name) => /task/i.test(name))).toEqual([
      "taskScope",
    ]);
    saveMapPreferences(storage, key, DEFAULT_MAP_PREFERENCES);
    expect(values.has(key)).toBe(false);
  });
});
