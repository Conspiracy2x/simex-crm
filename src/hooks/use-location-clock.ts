import { useEffect, useState } from "react";
import { MEMBER_LOCATION_MAX_AGE_MS } from "@/lib/member-location-visibility";

// Re-evaluate expiry even if polling fails, results are unchanged, or a tab was asleep.
export function useLocationClock(locations: ReadonlyArray<{ recorded_at: string }>) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      const expiries = locations
        .map((l) => Date.parse(l.recorded_at) + MEMBER_LOCATION_MAX_AGE_MS)
        .filter((expiry) => Number.isFinite(expiry) && expiry > time);
      const delay = Math.min(60_000, ...expiries.map((expiry) => expiry - time));
      timer = setTimeout(tick, Math.max(1, delay));
    };
    tick();
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [locations]);
  return now;
}
