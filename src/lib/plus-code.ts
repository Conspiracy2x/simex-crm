import { OpenLocationCode } from "open-location-code";
import { searchAddresses } from "./address-search";

const codec = new OpenLocationCode();

export type LocationPoint = { lat: number; lng: number };

type PlusCodeInput =
  | { kind: "empty" }
  | { kind: "invalid"; message: string }
  | { kind: "full"; point: LocationPoint }
  | { kind: "short"; code: string; locality: string };

function decodePoint(code: string): LocationPoint {
  const { latitudeCenter, longitudeCenter } = codec.decode(code);
  return { lat: latitudeCenter, lng: longitudeCenter };
}

export function plusCodeForPoint({ lat, lng }: LocationPoint) {
  return codec.encode(lat, lng, 11);
}

export function parsePlusCode(value: string): PlusCodeInput {
  const input = value.trim();
  if (!input) return { kind: "empty" };

  const separator = input.search(/[\s,]/);
  const code = (separator === -1 ? input : input.slice(0, separator)).toUpperCase();
  const plus = code.indexOf("+");
  // Open Location Codes have at most seven characters after the separator, even when shortened.
  // The decoder otherwise silently ignores extra characters and accepts misplaced padding.
  if (
    code.length - plus - 1 > 7 ||
    (code.includes("0") && (plus !== 8 || !/^[^0+]+0+\+$/.test(code)))
  ) {
    return { kind: "invalid", message: "Enter a valid Plus Code, such as 7MMGRC67+426." };
  }
  if (codec.isFull(code)) return { kind: "full", point: decodePoint(code) };
  if (!codec.isShort(code)) {
    return { kind: "invalid", message: "Enter a valid Plus Code, such as 7MMGRC67+426." };
  }

  const locality = separator === -1 ? "" : input.slice(separator).replace(/^[\s,]+/, "");
  if (locality.length < 3) {
    return {
      kind: "invalid",
      message: "Add the city or locality from Google Maps, or paste the full Plus Code.",
    };
  }
  return { kind: "short", code, locality };
}

export async function resolveShortPlusCode(code: string, locality: string, signal: AbortSignal) {
  const places = await searchAddresses(locality, signal, { localityOnly: true });
  const matches = new Map<string, { code: string; label: string; point: LocationPoint }>();
  for (const place of places) {
    const fullCode = codec.recoverNearest(code, place.latitude, place.longitude);
    if (!matches.has(fullCode)) {
      matches.set(fullCode, { code: fullCode, label: place.address, point: decodePoint(fullCode) });
    }
  }
  return [...matches.values()];
}
