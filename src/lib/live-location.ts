export const TRACKING_MAX_ACCURACY = 100;

export type TrackingStatus = {
  message: string;
  permissionDenied?: boolean;
  acquiredAt?: number;
  sharedAt?: number;
  accuracy?: number;
};

export const LOCATION_RETRY_EVENT = "simex:retry-location";

export const trackingPositionOptions = (highAccuracy: boolean): PositionOptions => ({
  enableHighAccuracy: highAccuracy,
  maximumAge: 0,
  timeout: highAccuracy ? 25_000 : 20_000,
});

export function classifyTrackingFix(fix: GeolocationPosition, now = Date.now()) {
  const { latitude, longitude, accuracy } = fix.coords;
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    !Number.isFinite(accuracy) ||
    accuracy < 0
  )
    return "invalid";
  if (
    !Number.isFinite(fix.timestamp) ||
    now - fix.timestamp > 90_000 ||
    fix.timestamp - now > 15_000
  )
    return "stale";
  return accuracy > TRACKING_MAX_ACCURACY ? "too_coarse" : "usable";
}

export function trackingPermissionHelp(userAgent: string, framed: boolean) {
  if (framed) return "Open CRM in its own tab, allow location access for the site, then retry.";
  if (/Android/i.test(userAgent))
    return "Allow Location for this site in Chrome, then check Android Settings → Apps → Chrome → Permissions → Location. If your location is too approximate, enable Precise location.";
  if (/iPhone|iPad|iPod|Macintosh.*Mobile/i.test(userAgent))
    return "Check the website’s Location setting and Settings → Privacy & Security → Location Services for your browser, then retry.";
  return "Allow Location in this website’s browser permissions, then retry.";
}
