import { describe, expect, it } from "vitest";
import {
  completedAfterTaskDay,
  nextDhakaMidnight,
  orderDailyTaskRows,
  taskCompletionPercentage,
  type DailyTaskRow,
} from "@/lib/daily-task-progress";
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
  function taskRow(
    id: string,
    due_at: string,
    priority: DailyTaskRow["task"]["priority"],
    status: DailyTaskRow["status"],
    completed_at?: string,
  ): DailyTaskRow {
    return {
      due_at,
      status,
      task: { id, priority, status: completed_at ? "completed" : status, completed_at },
    } as DailyTaskRow;
  }

  it("prioritizes unfinished tasks, then scheduled time and priority without mutating query data", () => {
    const rows = [
      taskRow("done", "2026-12-24T03:00:00Z", "urgent", "completed"),
      taskRow("later", "2026-12-24T06:00:00Z", "high", "pending"),
      taskRow("normal", "2026-12-24T05:00:00Z", "normal", "pending"),
      taskRow("urgent", "2026-12-24T05:00:00Z", "urgent", "in_progress"),
    ];
    expect(orderDailyTaskRows(rows).map(({ task }) => task.id)).toEqual([
      "urgent",
      "normal",
      "later",
      "done",
    ]);
    expect(rows[0]?.task.id).toBe("done");
  });

  it("identifies a later completion using Dhaka midnight while retaining historical status", () => {
    const due = "2026-12-23T09:00:00Z";
    const later = taskRow("a", due, "normal", "pending", "2026-12-23T18:00:00Z");
    const earlier = taskRow("b", due, "normal", "pending", "2026-12-23T17:59:59Z");
    expect(completedAfterTaskDay(later, "2026-12-23")).toBe(true);
    expect(completedAfterTaskDay(earlier, "2026-12-23")).toBe(false);
    expect(later.status).toBe("pending");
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
