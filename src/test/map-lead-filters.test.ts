import { describe, expect, it } from "vitest";
import { activeLock, hasMapPosition, mapLeadPredicate, toggleChoice } from "@/lib/map-lead-filters";
import type { Lead } from "@/hooks/use-leads";

const now = Date.parse("2026-12-07T03:00:00Z");
const lead = {
  id: "lead",
  name: "Bridge package",
  company_name: "SIMEX",
  deleted_at: null,
  company_category_id: "government",
  status: "new",
  priority: "high",
  progress: 100,
  estimated_value: 3_000_000,
  locked_in_value: null,
  owner_id: "employee",
  team_id: "field",
  created_at: "2026-12-06T23:00:00Z",
  next_follow_up_at: "2026-12-07T04:00:00Z",
  latitude: 23.81,
  longitude: 90.41,
} as Lead;

describe("smart map lead filters", () => {
  it("combines category OR with employee, team, status and value AND", () => {
    const match = mapLeadPredicate(
      {
        categories: ["steel", "government"],
        ownerIds: ["employee", "another employee"],
        teamIds: ["field", "another team"],
        statuses: ["new"],
        minValue: "2000000",
        maxValue: "4000000",
        progress: ["100"],
        q: "simex",
      },
      now,
      new Map(),
    );
    expect(match(lead)).toBe(true);
    expect(match({ ...lead, company_category_id: "steel" })).toBe(true);
    expect(match({ ...lead, company_category_id: "marine" })).toBe(false);
    expect(match({ ...lead, team_id: "office" })).toBe(false);
    expect(match({ ...lead, estimated_value: null })).toBe(false);
    expect(match({ ...lead, deleted_at: "2026-12-07" })).toBe(false);
  });

  it("combines multiple team and employee selections and scopes option counts to other groups", () => {
    const filters = {
      teamIds: ["field", "design"],
      ownerIds: ["employee", "acolleague"],
      categories: ["government"],
    };
    const testLead = { ...lead, team_id: "design", owner_id: "acolleague" };
    const match = mapLeadPredicate(filters, now, new Map());
    expect(match(testLead)).toBe(true);
    expect(match({ ...testLead, owner_id: "outsider" })).toBe(false);
    expect(match({ ...testLead, team_id: "finance" })).toBe(false);
    const possibleOwner = mapLeadPredicate(filters, now, new Map(), "ownerIds");
    expect(possibleOwner({ ...testLead, owner_id: "outsider" })).toBe(true);
    expect(possibleOwner({ ...testLead, team_id: "finance" })).toBe(false);
  });

  it("keeps matching category counts independent of selected categories", () => {
    expect(mapLeadPredicate({ categories: ["steel"] }, now, new Map(), "categories")(lead)).toBe(
      true,
    );
    expect(toggleChoice(["steel", "government"], "steel")).toEqual(["government"]);
    expect(hasMapPosition({ latitude: 0, longitude: 0 })).toBe(true);
    expect(hasMapPosition({ latitude: 23, longitude: null })).toBe(false);
    expect(hasMapPosition({ latitude: 91, longitude: 90 })).toBe(false);
  });

  it("uses the active secured value and excludes team-only assignments from unassigned", () => {
    expect(activeLock({ ...lead, status: "lost", locked_in_value: 100 })).toBe(false);
    expect(mapLeadPredicate({ lockIn: "locked" }, now, new Map())(lead)).toBe(false);
    expect(
      mapLeadPredicate({ lockIn: "locked" }, now, new Map())({ ...lead, locked_in_value: 1 }),
    ).toBe(true);
    const unassigned = mapLeadPredicate({ unassigned: true }, now, new Map());
    expect(unassigned({ ...lead, owner_id: null })).toBe(false);
    expect(unassigned({ ...lead, owner_id: null, team_id: null })).toBe(true);
  });

  it("reuses stored priority levels and toggles within the current priority group", () => {
    const select = mapLeadPredicate(
      { priorities: toggleChoice(["normal"], "high") },
      now,
      new Map(),
    );
    expect(select(lead)).toBe(true);
    expect(select({ ...lead, priority: "normal" })).toBe(true);
    expect(select({ ...lead, priority: "low" })).toBe(false);
  });

  it("classifies follow-ups by Dhaka day and includes open task dates and recent leads", () => {
    expect(mapLeadPredicate({ followUps: ["Due today"], recent: true }, now, new Map())(lead)).toBe(
      true,
    );
    expect(mapLeadPredicate({ followUps: ["Overdue"] }, now, new Map())(lead)).toBe(false);
    expect(
      mapLeadPredicate(
        { followUps: ["Overdue"] },
        now,
        new Map([["lead", ["2026-12-07T01:00:00Z"]]]),
      )(lead),
    ).toBe(true);
    expect(
      mapLeadPredicate(
        { followUps: ["Upcoming"] },
        now,
        new Map([["lead", ["2026-12-07T18:00:00Z"]]]),
      )(lead),
    ).toBe(true);
  });
});
