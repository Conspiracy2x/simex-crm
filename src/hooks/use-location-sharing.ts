import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import {
  crmRpc,
  crmTable,
  distanceMeters,
  inTrackingHours,
  type TrackingSettings,
} from "@/lib/customer-workflows";

export const LOCATION_STATUS_KEY = ["location-sharing-status"] as const;

export function useTrackingSettings() {
  const { profile } = useMe();
  return useQuery({
    queryKey: ["crm-tracking-settings", profile.organization_id],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_tracking_settings")
        .select("*")
        .eq("organization_id", profile.organization_id)
        .maybeSingle();
      if (error) throw error;
      return data as TrackingSettings | null;
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

export function useLocationSharing() {
  const me = useMe();
  const { data: settings } = useTrackingSettings();
  const qc = useQueryClient();
  const org = me.profile.organization_id;
  const sharing = me.profile.location_sharing && me.isActive;

  useEffect(() => {
    if (typeof window === "undefined" || (!me.isAdmin && !me.isManager)) return;
    let refresh: number | undefined;
    const channel = supabase
      .channel(`crm-locations:${org}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, () => {
        if (refresh !== undefined) return;
        refresh = window.setTimeout(() => {
          refresh = undefined;
          void qc.invalidateQueries({ queryKey: ["locations", "latest"] });
          void qc.invalidateQueries({ queryKey: ["locations", "today"] });
        }, 900);
      })
      .on("broadcast", { event: "consent_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["people"] });
        void qc.invalidateQueries({ queryKey: ["locations"] });
      })
      .subscribe();
    return () => {
      window.clearTimeout(refresh);
      void supabase.removeChannel(channel);
    };
  }, [org, qc, me.isAdmin, me.isManager]);

  useEffect(() => {
    const channel = supabase
      .channel(`crm-location-consent:${me.id}`, { config: { private: true } })
      .on("broadcast", { event: "consent_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["me"] });
        void qc.invalidateQueries({ queryKey: ["locations", "mine"] });
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [me.id, qc]);

  useEffect(() => {
    const status = (value: string) => {
      const changed = qc.getQueryData(LOCATION_STATUS_KEY) !== value;
      qc.setQueryData(LOCATION_STATUS_KEY, value);
      const diagnostic =
        value === "GPS unavailable" || value === "GPS accuracy unavailable"
          ? "gps_unavailable"
          : value === "Location permission denied"
            ? "permission_denied"
            : value === "GPS reading rejected"
              ? "invalid_reading"
              : value.startsWith("Sharing active")
                ? "active"
                : null;
      if (
        changed &&
        diagnostic &&
        sharing &&
        settings &&
        inTrackingHours(settings) &&
        navigator.onLine
      )
        void crmRpc("crm_report_location_status", { _status: diagnostic }).catch(() => undefined);
    };
    if (!sharing) {
      status("Sharing disabled");
      return;
    }
    if (!settings) {
      status("Waiting for the company tracking schedule");
      return;
    }
    if (!navigator.geolocation) {
      status("GPS unavailable");
      return;
    }
    const geolocation = navigator.geolocation;
    const key = `simex-gps-${me.id}`;
    let disposed = false;
    let timer: number | undefined;
    let watch: number | undefined;
    let release: (() => void) | undefined;
    let permission: PermissionStatus | undefined;
    let running = false;
    let browserLocksAvailable = !!navigator.locks;
    let generation = 0;
    let last: { latitude: number; longitude: number; at: number } | undefined;
    let stationarySince = 0;
    let accurate = false;

    function clear() {
      if (timer !== undefined) window.clearTimeout(timer);
      if (watch !== undefined) geolocation.clearWatch(watch);
      timer = undefined;
      watch = undefined;
    }
    function schedule(milliseconds: number) {
      if (disposed) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(tick, milliseconds);
    }
    function pause() {
      ++generation;
      clear();
      release?.();
      release = undefined;
    }
    function tick() {
      if (disposed || running) return;
      if (document.visibilityState === "hidden") {
        pause();
        status("Paused in the background");
        return;
      }
      if (!inTrackingHours(settings!)) {
        pause();
        status("Outside working hours");
        schedule(15000);
        return;
      }
      if (!navigator.onLine) {
        pause();
        status("Offline");
        return;
      }
      if (permission?.state === "denied") {
        pause();
        status("Location permission denied");
        return;
      }
      if (browserLocksAvailable && !release) {
        running = true;
        void navigator.locks
          .request(key, { ifAvailable: true }, async (lock) => {
            running = false;
            if (disposed || document.visibilityState === "hidden") return;
            if (!lock) {
              status("Sharing in another tab");
              schedule(15000);
              return;
            }
            await new Promise<void>((resolve) => {
              release = resolve;
              tick();
            });
          })
          .catch(() => {
            running = false;
            browserLocksAvailable = false;
            schedule(0);
          });
        return;
      }
      if (!browserLocksAvailable) {
        // Older browsers share a short per-user lease. The RPC also throttles simultaneous uploads.
        try {
          const now = Date.now();
          const existing = localStorage.getItem(key);
          if (existing && !release && Number(existing.split(":")[0]) > now) {
            status("Sharing in another tab");
            schedule(15000);
            return;
          }
          const token = `${now + (settings!.idle_seconds + 30) * 1000}:${crypto.randomUUID()}`;
          localStorage.setItem(key, token);
          release = () => {
            if (localStorage.getItem(key) === token) localStorage.removeItem(key);
          };
        } catch {
          /* The server still rejects duplicate writes when storage is unavailable. */
        }
      }
      if (watch !== undefined) return;
      const request = ++generation;
      if (!last) status("Acquiring location");
      watch = geolocation.watchPosition(
        async (fix) => {
          if (request !== generation || disposed) return;
          clear();
          if (!inTrackingHours(settings!) || document.visibilityState === "hidden") {
            wake();
            return;
          }
          const { latitude, longitude, accuracy } = fix.coords;
          if (
            !Number.isFinite(accuracy) ||
            accuracy < 0 ||
            accuracy > 100 ||
            !Number.isFinite(latitude) ||
            Math.abs(latitude) > 90 ||
            !Number.isFinite(longitude) ||
            Math.abs(longitude) > 180 ||
            !Number.isFinite(fix.timestamp) ||
            Date.now() - fix.timestamp > 90000
          ) {
            status("GPS accuracy unavailable");
            accurate = !accurate;
            schedule(accurate ? 3000 : 30000);
            return;
          }
          const now = Date.now();
          const stationary =
            !!last && distanceMeters(last, { latitude, longitude }) <= Math.max(50, accuracy);
          stationarySince = stationary ? stationarySince || last!.at : 0;
          const seconds = stationary
            ? now - stationarySince > 600000
              ? settings!.idle_seconds
              : settings!.stationary_seconds
            : settings!.moving_seconds;
          try {
            const result = await crmRpc<string>("crm_record_location", {
              _lat: latitude,
              _lng: longitude,
              _accuracy: accuracy,
              _observed: new Date(fix.timestamp).toISOString(),
            });
            if (request !== generation || disposed) return;
            if (result === "recorded") {
              last = { latitude, longitude, at: now };
              accurate = false;
              status(stationary ? "Sharing active · Stationary" : "Sharing active");
              void qc.invalidateQueries({ queryKey: ["locations", "mine"] });
              void qc.invalidateQueries({ queryKey: ["locations", "latest"] });
            } else if (result !== "duplicate") {
              status(
                result === "outside_hours"
                  ? "Outside working hours"
                  : result === "sharing_disabled"
                    ? "Sharing disabled"
                    : "GPS reading rejected",
              );
              schedule(15000);
              return;
            }
            schedule(seconds * 1000);
          } catch {
            if (request !== generation || disposed) return;
            status(navigator.onLine ? "Location upload failed · Retrying" : "Offline");
            schedule(15000);
          }
        },
        (error) => {
          if (request !== generation || disposed) return;
          clear();
          status(error.code === 1 ? "Location permission denied" : "GPS unavailable");
          if (error.code === 1) {
            pause();
            schedule(60000);
            return;
          }
          accurate = !accurate;
          schedule(accurate ? 3000 : 30000);
        },
        { enableHighAccuracy: accurate, maximumAge: 0, timeout: 15000 },
      );
    }
    function wake() {
      pause();
      schedule(0);
    }
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("offline", wake);
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then((value) => {
        if (disposed) return;
        permission = value;
        value.addEventListener("change", wake);
      })
      .catch(() => undefined);
    let wasInHours = inTrackingHours(settings);
    const watchSchedule = window.setInterval(() => {
      const allowed = inTrackingHours(settings);
      if (allowed !== wasInHours) {
        wasInHours = allowed;
        wake();
      }
    }, 5000);
    tick();
    return () => {
      window.clearInterval(watchSchedule);
      disposed = true;
      pause();
      permission?.removeEventListener("change", wake);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", wake);
    };
  }, [me.id, qc, settings, sharing]);
}
