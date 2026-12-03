// Browser geolocation with a friendlier error and a low-accuracy retry.
export function getPosition(
  onOk: (p: GeolocationPosition) => void,
  onErr: (e: GeolocationPositionError | null) => void,
) {
  if (typeof navigator === "undefined" || !navigator.geolocation) return onErr(null);
  navigator.geolocation.getCurrentPosition(
    onOk,
    (err) => {
      if (err.code === err.PERMISSION_DENIED) return onErr(err);
      // GPS timed out or unavailable: retry with network-based location.
      navigator.geolocation.getCurrentPosition(onOk, onErr, {
        enableHighAccuracy: false,
        timeout: 20_000,
        maximumAge: 300_000,
      });
    },
    { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
  );
}

export function locationErrorMessage(err: GeolocationPositionError | null): string {
  if (!err) return "Location is not available in this browser";
  if (err.code === err.PERMISSION_DENIED) {
    const framed = typeof window !== "undefined" && window.self !== window.top;
    return framed
      ? "Location is blocked inside this preview frame. Open the app in its own tab to use your location."
      : "Location access is blocked for this site. Allow it in your browser's site settings and try again.";
  }
  if (err.code === err.TIMEOUT)
    return "Finding your location took too long. Try again, ideally with GPS or Wi-Fi on.";
  return "Your device couldn't determine a location right now. Try again in a moment.";
}

export function getPositionAsync(): Promise<GeolocationPosition> {
  return new Promise((res, rej) =>
    getPosition(res, (e) => rej(new Error(locationErrorMessage(e)))),
  );
}
