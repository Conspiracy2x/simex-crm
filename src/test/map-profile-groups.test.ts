import { describe, expect, it } from "vitest";
import { mapDirectory, mapProfileGroups } from "@/lib/map-profile-groups";
import type { Person } from "@/hooks/use-directory";
const person = (id: string, role: Person["role"], status = "active") =>
  ({ id, role, status }) as Person;

describe("map role grouping", () => {
  it("uses the current session role, preserves scope, and excludes developers and inactive people", () => {
    const profiles = [
      person("me", "employee"),
      person("admin", "admin"),
      person("staff", "employee"),
      person("dev", "developer"),
      person("other", "manager"),
      person("inactive", "manager", "deactivated"),
    ];
    const directory = mapDirectory(profiles, { id: "me", profile: profiles[0]!, role: "manager" });
    const reporting = new Map([
      ["me", null],
      ["admin", null],
      ["staff", "me"],
      ["dev", null],
      ["inactive", null],
    ]);
    const groups = mapProfileGroups(directory, reporting, null);
    expect(groups.managers.map((p) => p.id)).toEqual(["me"]);
    expect(groups.admins.map((p) => p.id)).toEqual(["admin"]);
    expect(groups.employees.map((p) => p.id)).toEqual(["staff"]);
    expect(mapProfileGroups(directory, reporting, "me").admins).toEqual([]);
  });
  it("does not show even the current profile outside reporting scope", () => {
    const self = person("me", "manager");
    expect(
      mapProfileGroups(
        mapDirectory([], { id: "me", profile: self, role: "manager" }),
        new Map(),
        null,
      ).managers,
    ).toEqual([]);
  });
});
