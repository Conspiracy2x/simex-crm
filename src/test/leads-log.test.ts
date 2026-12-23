import { describe, expect, it } from "vitest";
import { activityTitle, activityValue, logDate, logTime } from "@/lib/leads-log";

describe("Leads Log display", () => {
  it("groups dates and displays exact Dhaka time with AM/PM", () => {
    expect(logTime("2026-12-06T18:30:25.000Z")).toBe("12:30:25 AM");
    expect(logTime("2026-12-07T07:00:01.000Z")).toBe("1:00:01 PM");
    expect(logDate("2026-12-06T18:30:25.000Z")).toBe(logDate("2026-12-07T07:00:01.000Z"));
  });

  it("keeps before-and-after values readable and financial amounts exact", () => {
    const name = (id: string) => ({ one: "Employee A", two: "Employee B" })[id as "one" | "two"];
    expect(activityValue("progress", "40", name, name)).toBe("40%");
    expect(activityValue("estimated_value", "3000000.01", name, name)).toBe("See customer details");
    expect(activityValue("owner_id", "one", name, name)).toBe("Employee A");
    expect(activityValue("owner_id", "two", name, name)).toBe("Employee B");
    expect(activityValue("owner_id", null, name, name)).toBe("—");
    expect(
      activityTitle({
        action: "lead.updated",
        category: "progress",
        description: null,
        changes: [{ field: "progress", before: "40", after: "75" }],
      }),
    ).toBe("Progress changed");
  });
});
