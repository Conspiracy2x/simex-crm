// Presentation-only expiry: historical locations and member accounts remain untouched.
export const MEMBER_LOCATION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function isMemberLocationVisible(recordedAt: string, now: number): boolean {
  const recorded = Date.parse(recordedAt);
  return Number.isFinite(recorded) && now - recorded < MEMBER_LOCATION_MAX_AGE_MS;
}

export function latestMemberPositions<
  T extends { user_id: string; recorded_at: string; latitude: number; longitude: number },
>(locations: readonly T[], now: number): T[] {
  const latest = new Map<string, T>();
  for (const location of locations) {
    const { user_id, recorded_at, latitude, longitude } = location;
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      !isMemberLocationVisible(recorded_at, now) ||
      Date.parse(recorded_at) > now + 60_000
    )
      continue;
    const previous = latest.get(user_id);
    if (!previous || Date.parse(recorded_at) > Date.parse(previous.recorded_at))
      latest.set(user_id, location);
  }
  return [...latest.values()];
}
