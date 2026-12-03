// Presentation-only expiry: historical locations and member accounts remain untouched.
export const MEMBER_LOCATION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function isMemberLocationVisible(recordedAt: string, now: number): boolean {
  const recorded = Date.parse(recordedAt);
  return Number.isFinite(recorded) && now - recorded < MEMBER_LOCATION_MAX_AGE_MS;
}
