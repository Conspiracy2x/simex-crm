import { z } from "zod";

export type AddressSuggestion = {
  id: string;
  address: string;
  latitude: number;
  longitude: number;
};
export type AddressBias = { lat: number; lng: number };

const featureSchema = z.object({
  geometry: z.object({
    type: z.literal("Point"),
    coordinates: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
  }),
  properties: z.record(z.string(), z.unknown()),
});

export function parseAddressSuggestions(body: unknown): AddressSuggestion[] {
  const collection = z.object({ features: z.array(z.unknown()) }).safeParse(body);
  if (!collection.success)
    throw new Error(
      "Address search returned an invalid response. Enter the address manually or try again.",
    );
  const results: AddressSuggestion[] = [];
  const seen = new Set<string>();
  for (const raw of collection.data.features) {
    const parsed = featureSchema.safeParse(raw);
    if (!parsed.success) continue;
    const { properties: p, geometry } = parsed.data;
    const text = (key: string) => (typeof p[key] === "string" ? String(p[key]).trim() : "");
    const street = [text("housenumber"), text("street")].filter(Boolean).join(" ");
    const parts = [
      text("name"),
      street,
      text("district"),
      text("city") || text("town") || text("village"),
      text("state"),
      text("postcode"),
      text("country"),
    ];
    const address = [...new Set(parts.filter(Boolean))].join(", ");
    if (!address) continue;
    const [longitude, latitude] = geometry.coordinates;
    const id = `${String(p["osm_type"] ?? "")}:${String(p["osm_id"] ?? "")}:${latitude}:${longitude}`;
    if (seen.has(id)) continue;
    seen.add(id);
    results.push({ id, address, latitude, longitude });
  }
  return results.slice(0, 5);
}

export function selectedAddressFields(suggestion: AddressSuggestion) {
  return {
    address: suggestion.address,
    latitude: suggestion.latitude,
    longitude: suggestion.longitude,
  };
}

// Photon supplies OSM/ODbL data, including coordinates, in the search response.
// No second geocoding request or proprietary coordinate-retention period is required.
export async function searchAddresses(
  query: string,
  signal: AbortSignal,
  { bias, localityOnly }: { bias?: AddressBias | undefined; localityOnly?: boolean } = {},
): Promise<AddressSuggestion[]> {
  const input = z.string().trim().min(3).max(200).parse(query);
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", input);
  url.searchParams.set("limit", "5");
  url.searchParams.set("lang", "en");
  if (localityOnly) {
    for (const layer of ["city", "district", "locality", "county"])
      url.searchParams.append("layer", layer);
  }
  if (
    bias &&
    Number.isFinite(bias.lat) &&
    Number.isFinite(bias.lng) &&
    Math.abs(bias.lat) <= 90 &&
    Math.abs(bias.lng) <= 180
  ) {
    url.searchParams.set("lat", String(bias.lat));
    url.searchParams.set("lon", String(bias.lng));
  }
  const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (!response.ok) {
    if (response.status === 429)
      throw new Error(
        "Address search is busy. Please wait before trying again, or enter the address manually.",
      );
    throw new Error(
      "Address search is unavailable. Enter the address manually or try again later.",
    );
  }
  return parseAddressSuggestions(await response.json());
}

// Call only after a user requests an approximate label. Keep precise employee coordinates
// in the CRM by sending the rounded neighborhood center to the existing geocoder.
export async function lookupStopArea(lat: string, lng: string, signal: AbortSignal) {
  const url = new URL("https://photon.komoot.io/reverse");
  url.searchParams.set("lat", lat);
  url.searchParams.set("lon", lng);
  url.searchParams.set("limit", "1");
  url.searchParams.set("lang", "en");
  for (const layer of ["city", "district", "locality", "county"])
    url.searchParams.append("layer", layer);
  const response = await fetch(url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  if (!response.ok) throw new Error("Approximate area lookup failed");
  return parseAddressSuggestions(await response.json())[0]?.address ?? null;
}
