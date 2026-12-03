// Browser-safe helpers that decide a member's map colour from territory assignments.
export type Zone = "inside" | "outside" | "none";
type Ring = number[][];
type Geometry = { type: string; coordinates: unknown } | null | undefined;

function inRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(lng: number, lat: number, rings: Ring[]): boolean {
  if (!rings[0] || !inRing(lng, lat, rings[0])) return false;
  return !rings.slice(1).some((hole) => inRing(lng, lat, hole));
}

export function pointInGeometry(lat: number, lng: number, geom: unknown): boolean {
  let g = geom as Geometry | { type: "Feature"; geometry: Geometry };
  if (g && g.type === "Feature") g = (g as { geometry: Geometry }).geometry;
  if (!g || !("coordinates" in g)) return false;
  if (g.type === "Polygon") return inPolygon(lng, lat, g.coordinates as Ring[]);
  if (g.type === "MultiPolygon")
    return (g.coordinates as Ring[][]).some((p) => inPolygon(lng, lat, p));
  return false;
}

export type ZoneTerritory = {
  geojson: unknown;
  status: string;
  assigned_to: string | null;
  team_id: string | null;
};

/** Green = inside an assigned territory, red = assigned but outside all of them, blue = not assigned to any. */
export function memberZone(
  userId: string,
  teamIds: string[],
  lat: number,
  lng: number,
  territories: ZoneTerritory[],
): Zone {
  const mine = territories.filter(
    (t) =>
      t.status === "active" &&
      (t.assigned_to === userId ||
        (!t.assigned_to && t.team_id != null && teamIds.includes(t.team_id))),
  );
  if (!mine.length) return "none";
  return mine.some((t) => pointInGeometry(lat, lng, t.geojson)) ? "inside" : "outside";
}
