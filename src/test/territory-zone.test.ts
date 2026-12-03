import { describe, expect, it } from "vitest";
import { memberZone } from "@/lib/territory-zone";

const square = {
  type: "Polygon",
  coordinates: [
    [
      [90, 23],
      [91, 23],
      [91, 24],
      [90, 24],
      [90, 23],
    ],
  ],
};
const terr = [{ geojson: square, status: "active", assigned_to: "u1", team_id: "t1" }];

describe("member map colour", () => {
  it("is green when an assigned member is inside their territory", () => {
    expect(memberZone("u1", [], 23.5, 90.5, terr)).toBe("inside");
  });
  it("is red when an assigned member is outside their territory", () => {
    expect(memberZone("u1", [], 25, 92, terr)).toBe("outside");
  });
  it("is blue for members not assigned to any territory", () => {
    expect(memberZone("u2", ["t1"], 23.5, 90.5, terr)).toBe("none");
  });
  it("counts team members when the territory has no single assignee", () => {
    const team = [{ ...terr[0]!, assigned_to: null }];
    expect(memberZone("u3", ["t1"], 23.5, 90.5, team)).toBe("inside");
  });
});
