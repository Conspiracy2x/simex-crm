import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { useOrgSettings } from "@/hooks/use-directory";

/**
 * While the signed-in employee has location sharing switched on and this tab is open,
 * send their browser position at the organization's configured interval.
 * Browsers do not reliably report location once the tab is closed or backgrounded.
 */
export function useLocationSharing() {
  const me = useMe();
  const { data } = useOrgSettings();
  const qc = useQueryClient();
  const lastSent = useRef<{ t: number; lat: number; lng: number } | null>(null);
  const sharing = me.profile.location_sharing && me.isActive;
  const intervalSec = data?.settings?.location_update_seconds ?? 60;

  useEffect(() => {
    if (!sharing || typeof navigator === "undefined" || !navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const prev = lastSent.current;
        const now = Date.now();
        const moved =
          !prev ||
          Math.abs(prev.lat - latitude) > 0.0003 ||
          Math.abs(prev.lng - longitude) > 0.0003;
        if (prev && now - prev.t < intervalSec * 1000 && !moved) return;
        if (prev && now - prev.t < 15_000) return;
        lastSent.current = { t: now, lat: latitude, lng: longitude };
        void supabase
          .from("employee_locations")
          .insert({
            latitude,
            longitude,
            accuracy_m: accuracy,
            user_id: me.id,
            organization_id: me.profile.organization_id,
          })
          .then(({ error }) => {
            if (!error) void qc.invalidateQueries({ queryKey: ["locations"] });
          });
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [sharing, intervalSec, me.id, me.profile.organization_id, qc]);
}
