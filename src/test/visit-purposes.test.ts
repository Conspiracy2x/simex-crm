import { describe, expect, it } from "vitest";
import {
  groupVisitPurposes,
  frequentVisitPurposes,
  matchingVisitPurpose,
  resolveVisitPurpose,
} from "@/lib/visit-purposes";
import type { WorkflowOption } from "@/hooks/use-workflow-options";
const option = (label: string, position: number, active = true): WorkflowOption => ({
  id: String(position),
  kind: "visit_purpose",
  label,
  position,
  active,
});
describe("shared visit purpose options", () => {
  it("respects active configured options, custom labels, duplicate handling and order", () => {
    const rows = [
      option("Sales discussion", 2),
      option("sales discussion", 3),
      option("Custom meeting", 1),
      option("Site inspection", 4, false),
      option("Other", 5),
    ];
    expect(groupVisitPurposes(rows)).toEqual([
      { category: "Custom purposes", labels: ["Custom meeting"] },
      { category: "Sales", labels: ["Sales discussion"] },
      { category: "General", labels: ["Other"] },
    ]);
    expect(frequentVisitPurposes(rows)).toEqual(["Custom meeting", "Sales discussion"]);
    expect(frequentVisitPurposes(rows, { "2": 8 })).toEqual(["Sales discussion", "Custom meeting"]);
  });
  it("persists custom Other descriptions and original saved labels", () => {
    expect(resolveVisitPurpose("Other", "  Custom visit  ")).toBe("Custom visit");
    expect(resolveVisitPurpose("Historical purpose", "")).toBe("Historical purpose");
    expect(resolveVisitPurpose("Other", " ")).toBe("");
  });
  it("matches location-specific visits first, on the same Dhaka day within two hours", () => {
    const arrival = Date.parse("2026-12-30T10:00:00+06:00");
    const row = (
      id: string,
      due_at: string,
      visit_location_id: string | null,
      visit_purpose: string,
    ) => ({ id, due_at, visit_location_id, visit_purpose });
    const rows = [
      row("1", "2026-12-30T10:05:00+06:00", null, "General follow-up"),
      row("2", "2026-12-30T11:00:00+06:00", "site", "Site inspection"),
      row("3", "2026-12-30T10:01:00+06:00", "another", "Other site"),
      row("4", "2026-12-30T13:00:00+06:00", "site", "Too late"),
    ];
    expect(matchingVisitPurpose(rows, arrival, "site")).toBe("Site inspection");
    expect(matchingVisitPurpose(rows, arrival, null)).toBe("General follow-up");
    expect(
      matchingVisitPurpose(
        [row("5", "2026-12-29T23:30:00+06:00", null, "Yesterday")],
        Date.parse("2026-12-30T00:15:00+06:00"),
        null,
      ),
    ).toBeNull();
  });
});
