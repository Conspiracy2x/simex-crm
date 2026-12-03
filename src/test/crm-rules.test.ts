import { describe, expect, it } from "vitest";
import { LEAD_STATUSES, LOST_REASONS, TRANSFER_REASONS, isTaskOverdue, leadCode } from "@/lib/crm";

describe("lead workflow vocabulary", () => {
  it("has the ten approved statuses in order", () => {
    expect(LEAD_STATUSES.map((s) => s.value)).toEqual([
      "new",
      "contacted",
      "qualified",
      "site_visit_scheduled",
      "site_visit_completed",
      "proposal_sent",
      "negotiation",
      "on_hold",
      "won",
      "lost",
    ]);
  });
  it("offers exactly the allowed lost reasons", () => {
    expect(LOST_REASONS.map((r) => r.value)).toEqual([
      "price",
      "competitor",
      "timing",
      "budget",
      "not_qualified",
      "other",
    ]);
  });
  it("offers exactly the allowed transfer reasons", () => {
    expect(TRANSFER_REASONS.map((r) => r.value)).toEqual([
      "workload",
      "territory_reassignment",
      "employee_unavailable",
      "employee_departure",
      "management_decision",
      "other",
    ]);
  });
});

describe("overdue tasks are derived, not stored", () => {
  const now = new Date("2026-06-01T12:00:00Z").getTime();
  it("open task past its due date is overdue", () => {
    expect(isTaskOverdue({ status: "pending", due_at: "2026-06-01T11:59:00Z" }, now)).toBe(true);
    expect(isTaskOverdue({ status: "in_progress", due_at: "2026-05-01T00:00:00Z" }, now)).toBe(
      true,
    );
  });
  it("completed, cancelled, future or undated tasks are not overdue", () => {
    expect(isTaskOverdue({ status: "completed", due_at: "2026-05-01T00:00:00Z" }, now)).toBe(false);
    expect(isTaskOverdue({ status: "cancelled", due_at: "2026-05-01T00:00:00Z" }, now)).toBe(false);
    expect(isTaskOverdue({ status: "pending", due_at: "2026-06-02T00:00:00Z" }, now)).toBe(false);
    expect(isTaskOverdue({ status: "pending", due_at: null }, now)).toBe(false);
  });
});

describe("lead codes", () => {
  it("formats lead numbers as L-00042", () => {
    expect(leadCode(42)).toBe("L-00042");
  });
});
