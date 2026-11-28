import { afterEach, describe, expect, it, vi } from "vitest";
import { parsePlusCode, plusCodeForPoint, resolveShortPlusCode } from "@/lib/plus-code";

function locality(name: string, longitude: number, latitude: number) {
  return {
    geometry: { type: "Point", coordinates: [longitude, latitude] },
    properties: { name },
  };
}

function mockLocalities(...features: ReturnType<typeof locality>[]) {
  const request = vi.fn(async (_url: URL) => Response.json({ features }));
  vi.stubGlobal("fetch", request);
  return request;
}

afterEach(() => vi.unstubAllGlobals());

describe("lead Plus Codes", () => {
  it("decodes a full code locally to the center of the encoded area", () => {
    const request = mockLocalities();
    const result = parsePlusCode("  7mmgrc67+426  ");
    expect(result).toMatchObject({ kind: "full" });
    if (result.kind !== "full") throw new Error("Expected a decoded location");
    expect(result.point.lat).toBeCloseTo(23.8102875, 10);
    expect(result.point.lng).toBeCloseTo(90.412515625, 10);
    expect(plusCodeForPoint(result.point)).toBe("7MMGRC67+426");
    expect(request).not.toHaveBeenCalled();
  });

  it("parses a Google Maps short code and its locality", () => {
    expect(parsePlusCode("rc67+426 Dhaka, Bangladesh")).toEqual({
      kind: "short",
      code: "RC67+426",
      locality: "Dhaka, Bangladesh",
    });
  });

  it("rejects invalid codes and short codes without a locality, and permits clearing", () => {
    expect(parsePlusCode("RC67+426")).toMatchObject({ kind: "invalid" });
    expect(parsePlusCode("NOT+A CODE")).toMatchObject({ kind: "invalid" });
    expect(parsePlusCode(" ")).toEqual({ kind: "empty" });
  });

  it("uses only the locality to recover a short code and groups identical results", async () => {
    const request = mockLocalities(
      locality("Dhaka", 90.41, 23.81),
      locality("Dhaka District", 90.39, 23.8),
    );
    const { signal } = new AbortController();
    const matches = await resolveShortPlusCode("RC67+426", "Dhaka, Bangladesh", signal);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ code: "7MMGRC67+426", label: "Dhaka" });
    expect(request).toHaveBeenCalledWith(
      expect.any(URL),
      expect.objectContaining({ signal, credentials: "omit" }),
    );
    const [url] = request.mock.calls[0]!;
    expect(url.searchParams.get("q")).toBe("Dhaka, Bangladesh");
    expect(url.searchParams.getAll("layer")).toContain("city");
  });

  it("returns alternatives for ambiguous localities and no point when none match", async () => {
    const { signal } = new AbortController();
    mockLocalities(
      locality("Springfield, Illinois", -89.65, 39.78),
      locality("Springfield, Missouri", -93.29, 37.21),
    );
    expect(await resolveShortPlusCode("RC67+426", "Springfield", signal)).toHaveLength(2);
    mockLocalities();
    expect(await resolveShortPlusCode("RC67+426", "Unknown town", signal)).toEqual([]);
  });
});
