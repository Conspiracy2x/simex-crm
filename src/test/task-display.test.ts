import { describe, expect, it } from "vitest";
import { displayTaskTitle } from "@/lib/task-display";

describe("generated customer visit titles", () => {
  const task = {
    title: "Visit None — Sales discussion",
    kind: "site_visit",
    visit_purpose: "Sales discussion",
  };
  it("uses the authorized current customer name", () => {
    expect(displayTaskTitle(task, "Next Space")).toBe("Visit Next Space — Sales discussion");
  });
  it("avoids placeholder names when the customer is missing", () => {
    for (const name of [null, "", "None", "undefined"]) {
      expect(displayTaskTitle(task, name)).toBe("Visit customer — Sales discussion");
    }
  });
  it("preserves ordinary task titles", () => {
    expect(displayTaskTitle({ ...task, kind: "manual" }, "Next Space")).toBe(task.title);
  });
});
