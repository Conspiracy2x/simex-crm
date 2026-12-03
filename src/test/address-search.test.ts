import { describe, expect, it } from "vitest";
import { parseAddressSuggestions, selectedAddressFields } from "@/lib/address-search";
import { pointInGeometry } from "@/lib/territory-zone";

describe("OSM address selection", () => {
  const feature = {
    geometry: { type: "Point", coordinates: [90.4125, 23.8103] },
    properties: {
      osm_type: "N",
      osm_id: 123,
      name: "Office",
      housenumber: "12",
      street: "Lake Road",
      city: "Dhaka",
      country: "Bangladesh",
    },
  };
  it("maps GeoJSON longitude/latitude into permanent lead location fields without swapping coordinates", () => {
    const suggestion = parseAddressSuggestions({ features: [feature] })[0];
    expect(suggestion).toBeDefined();
    if (!suggestion) throw new Error("Expected suggestion");
    expect(selectedAddressFields(suggestion)).toEqual({
      address: "Office, 12 Lake Road, Dhaka, Bangladesh",
      latitude: 23.8103,
      longitude: 90.4125,
    });
  });
  it("selected coordinates work with the existing territory point-in-polygon logic", () => {
    const suggestion = parseAddressSuggestions({ features: [feature] })[0];
    if (!suggestion) throw new Error("Expected suggestion");
    const boundary = {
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
    expect(pointInGeometry(suggestion.latitude, suggestion.longitude, boundary)).toBe(true);
  });
  it("ignores invalid coordinates and duplicate places", () => {
    expect(
      parseAddressSuggestions({
        features: [
          feature,
          feature,
          { ...feature, geometry: { type: "Point", coordinates: [200, 23] } },
        ],
      }),
    ).toHaveLength(1);
  });
  it("handles no results without fabricating a location", () => {
    expect(parseAddressSuggestions({ features: [] })).toEqual([]);
  });
});
