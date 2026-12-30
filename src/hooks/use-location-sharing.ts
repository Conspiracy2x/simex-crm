import { officeSettingsOptions } from "@/lib/office-attendance";
import { toast } from "sonner";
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

import {
  classifyTrackingFix,
  LOCATION_RETRY_EVENT,
  TRACKING_MAX_ACCURACY,
  trackingPositionOptions,
  type TrackingStatus,
} from "@/lib/live-location";

export const locationStatusKey = (userId: string) => ["location-sharing-status", userId] as const;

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
  const sharing = me.profile.location_sharing && me.isActive;
  const office = useQuery({
    ...officeSettingsOptions(me.profile.organization_id),
    enabled: sharing,
  });
  const automaticOffice = !office.isError && !!office.data?.enabled && !!office.data.territory_id;
  const extension = useQuery({
    queryKey: ["attendance", "tracking-access", me.id],
    enabled:
      sharing && automaticOffice && (!!office.data?.early_minutes || !!office.data?.late_minutes),
    queryFn: ({ signal }) => crmRpc<string | null>("crm_office_tracking_access", {}, signal),
    refetchInterval: 15_000,
    staleTime: 0,
    retry: false,
  });
  const extendedUntil = extension.isError ? null : extension.data;

  useEffect(() => {
    let refresh: number | undefined;
    const channel = supabase
      .channel(`crm-location-consent:${me.id}`, { config: { private: true } })
      .on("broadcast", { event: "location_changed" }, () => {
        if (refresh !== undefined) return;
        refresh = window.setTimeout(() => {
          refresh = undefined;
          void qc.invalidateQueries({ queryKey: ["locations", "latest"] });
          void qc.invalidateQueries({ queryKey: ["locations", "today"] });
        }, 900);
      })
      .on("broadcast", { event: "visit_suggested" }, () => {
        void qc.invalidateQueries({ queryKey: ["crm-visits"] });
        toast.info("Possible customer visit", {
          description: "Review the detection in Map tools.",
        });
      })
      .on("broadcast", { event: "consent_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["me"] });
        void qc.invalidateQueries({ queryKey: ["people"] });
        void qc.invalidateQueries({ queryKey: ["locations"] });
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED")
          void qc.invalidateQueries({ queryKey: ["locations", "latest"] });
      });
    return () => {
      window.clearTimeout(refresh);
      void supabase.removeChannel(channel);
    };
  }, [me.id, qc]);

  useEffect(() => {
    const statusKey = locationStatusKey(me.id);
    const status = (message: string, details?: Partial<TrackingStatus>) => {
      const changed = qc.getQueryData<TrackingStatus>(statusKey)?.message !== message;
      qc.setQueryData<TrackingStatus>(statusKey, (previous) => ({
        ...previous,
        message,
        permissionDenied: message === "Location permission denied",
        ...details,
      }));
      const diagnostic =
        message === "GPS temporarily unavailable" || message === "Location request timed out"
          ? "gps_unavailable"
          : message === "Location permission denied"
            ? "permission_denied"
            : message === "Location reading rejected"
              ? "invalid_reading"
              : message.startsWith("Location shared")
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
      qc.setQueryData<TrackingStatus>(statusKey, { message: "Location sharing disabled" });
      return;
    }
    if (!settings) {
      status("Waiting for the company tracking schedule");
      return;
    }
    if (!window.isSecureContext) {
      status("Location sharing requires a secure HTTPS connection");
      return;
    }
    if (!navigator.geolocation) {
      status("Location is unavailable in this browser");
      return;
    }
    const geolocation = navigator.geolocation;
    let extensionCompleted = false;
    const allowed = () =>
      inTrackingHours(settings!) ||
      (!extensionCompleted &&
        automaticOffice &&
        !!extendedUntil &&
        Date.parse(extendedUntil) > Date.now());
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
    let failures = 0;
    let denied = false;
    let requestDeadline: number | undefined;
    let uploading = false;
    let uploadRequest: AbortController | undefined;
    let userRetry = false;
    let leaseToken: string | undefined;

    function clear() {
      if (timer !== undefined) window.clearTimeout(timer);
      if (watch !== undefined) geolocation.clearWatch(watch);
      window.clearTimeout(requestDeadline);
      timer = undefined;
      watch = undefined;
    }
    function schedule(milliseconds: number) {
      if (disposed) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        tick();
      }, milliseconds);
    }
    function pause() {
      ++generation;
      clear();
      uploadRequest?.abort();
      release?.();
      release = undefined;
    }
    function tick() {
      if (disposed || running || uploading) return;
      if (document.visibilityState === "hidden") {
        pause();
        status("Paused in the background");
        return;
      }
      if (!allowed()) {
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
      if (!userRetry && (denied || permission?.state === "denied")) {
        pause();
        status("Location permission denied");
        return;
      }
      if (!userRetry && permission?.state === "prompt") {
        pause();
        status("Allow location access using Retry Location");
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
          if (localStorage.getItem(key) !== token) {
            schedule(15000);
            return;
          }
          leaseToken = token;
          release = () => {
            leaseToken = undefined;
            try {
              if (localStorage.getItem(key) === token) localStorage.removeItem(key);
            } catch {
              // Storage availability can change while the app is open.
            }
          };
        } catch {
          /* The server still rejects duplicate writes when storage is unavailable. */
        }
      }
      if (watch !== undefined) return;
      const explicit = userRetry;
      userRetry = false;
      const request = ++generation;
      const current = () => request === generation && !disposed;
      const finish = () => {
        clear();
        ++generation;
      };
      const retry = () => {
        // Escalate once per recovery cycle; give the device a rest before another GPS attempt.
        ++failures;
        accurate = failures % 3 === 1;
        schedule(
          accurate ? 3000 : failures % 3 === 2 ? 5000 : Math.min(120_000, failures * 10_000),
        );
      };
      const fail = (code: number) => {
        if (!current()) return;
        finish();
        if (code === 1) {
          denied = true;
          status("Location permission denied");
        } else {
          status(code === 3 ? "Location request timed out" : "GPS temporarily unavailable");
          retry();
        }
      };
      const options = trackingPositionOptions(accurate);
      if (explicit || !last)
        status(
          explicit && permission?.state !== "granted"
            ? "Requesting location permission"
            : "Waiting for GPS",
        );
      try {
        watch = geolocation.watchPosition(
          async (fix) => {
            if (!current()) return;
            finish();
            const accepted = generation;
            if (!allowed() || document.visibilityState === "hidden" || !navigator.onLine) {
              wake();
              return;
            }
            const { latitude, longitude, accuracy } = fix.coords;
            const quality = classifyTrackingFix(fix);
            if (quality !== "usable") {
              if (quality === "too_coarse")
                status(
                  `Approximate fix (±${Math.round(accuracy)} m). Sharing requires ${TRACKING_MAX_ACCURACY} m or better`,
                  { acquiredAt: fix.timestamp, accuracy },
                );
              else
                status(
                  quality === "stale"
                    ? "Location fix is stale · Waiting for a fresh reading"
                    : "Location reading rejected",
                );
              retry();
              return;
            }
            failures = 0;
            accurate = false;
            const now = Date.now();
            const stationary =
              !!last && distanceMeters(last, { latitude, longitude }) <= Math.max(50, accuracy);
            stationarySince = stationary ? stationarySince || last!.at : 0;
            const seconds = stationary
              ? now - stationarySince > 600000
                ? settings!.idle_seconds
                : settings!.stationary_seconds
              : settings!.moving_seconds;
            status("Location acquired · Uploading location", {
              acquiredAt: fix.timestamp,
              accuracy,
            });
            uploading = true;
            const controller = new AbortController();
            uploadRequest = controller;
            const uploadDeadline = window.setTimeout(() => controller.abort(), 15_000);
            let delay = (automaticOffice ? Math.min(seconds, 45) : seconds) * 1000;
            try {
              const result = await crmRpc<string>(
                "crm_record_location",
                {
                  _lat: latitude,
                  _lng: longitude,
                  _accuracy: accuracy,
                  _observed: new Date(fix.timestamp).toISOString(),
                },
                controller.signal,
              );
              if (accepted !== generation || disposed) return;
              if (result === "recorded") {
                last = { latitude, longitude, at: now };
                status(stationary ? "Location shared · Stationary" : "Location shared", {
                  sharedAt: Date.now(),
                });
                void qc.invalidateQueries({ queryKey: ["locations", "mine"] });
                void qc.invalidateQueries({ queryKey: ["locations", "latest"] });
                if (automaticOffice)
                  void qc.invalidateQueries({ queryKey: ["attendance", "overview"] });
              } else if (result === "attendance_only" || result === "attendance_complete") {
                status(
                  result === "attendance_complete"
                    ? "Office attendance recorded · Extended tracking stopped"
                    : "Limited office attendance detection",
                );
                void qc.invalidateQueries({ queryKey: ["attendance"] });
                if (result === "attendance_complete") {
                  extensionCompleted = true;
                  pause();
                  delay = 15000;
                }
              } else if (result === "duplicate") {
                status("Location acquired · Already up to date");
                if (!last) void qc.invalidateQueries({ queryKey: ["locations", "mine"] });
              } else {
                status(
                  result === "outside_hours"
                    ? "Outside working hours"
                    : result === "sharing_disabled"
                      ? "Location sharing disabled"
                      : "Location reading rejected",
                );
                delay = 15000;
              }
            } catch {
              if (accepted !== generation || disposed) return;
              status(navigator.onLine ? "Location upload failed · Retrying" : "Offline");
              delay = 15000;
            } finally {
              window.clearTimeout(uploadDeadline);
              uploadRequest = undefined;
              uploading = false;
              if (!disposed) schedule(accepted === generation && !userRetry ? delay : 0);
            }
          },
          (error) => fail(error.code),
          options,
        );
        // Bound the watcher even if the browser never reports a result.
        requestDeadline = window.setTimeout(
          () => fail(3),
          explicit ? 60_000 : options.timeout! + 5000,
        );
      } catch {
        fail(2);
      }
    }
    function wake() {
      pause();
      schedule(0);
    }
    function manualRetry() {
      if (watch !== undefined || uploading || running) return;
      denied = false;
      failures = 0;
      accurate = false;
      userRetry = true;
      tick();
    }
    function permissionChanged() {
      denied = permission?.state === "denied";
      if (permission?.state === "granted" && watch !== undefined) {
        status("Waiting for GPS");
        return;
      }
      wake();
    }
    function leaseChanged(event: StorageEvent) {
      if (event.key !== key || !leaseToken || event.newValue === leaseToken) return;
      try {
        if (localStorage.getItem(key) === leaseToken) return;
      } catch {
        // If lease ownership cannot be checked, stop the current watch.
      }
      pause();
      status("Sharing in another tab");
      schedule(15000);
    }
    window.addEventListener("storage", leaseChanged);
    window.addEventListener("pagehide", pause);
    window.addEventListener(LOCATION_RETRY_EVENT, manualRetry);
    const resume = () => {
      if (timer === undefined && watch === undefined) tick();
    };
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    window.addEventListener("offline", wake);
    void navigator.permissions
      ?.query({ name: "geolocation" })
      .then((value) => {
        if (disposed) return;
        permission = value;
        value.addEventListener("change", permissionChanged);
        if (watch === undefined && (timer === undefined || value.state === "denied"))
          permissionChanged();
      })
      .catch(() => undefined);
    let wasInHours = allowed();
    const watchSchedule = window.setInterval(() => {
      const permitted = allowed();
      if (permitted !== wasInHours) {
        wasInHours = permitted;
        wake();
      }
    }, 5000);
    if (navigator.permissions) {
      // Give a permission-capable browser a moment to report its state, without relying on it.
      schedule(300);
    } else tick();
    return () => {
      window.clearInterval(watchSchedule);
      disposed = true;
      pause();
      permission?.removeEventListener("change", permissionChanged);
      window.removeEventListener(LOCATION_RETRY_EVENT, manualRetry);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("storage", leaseChanged);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", wake);
    };
  }, [me.id, qc, settings, sharing, automaticOffice, extendedUntil]);
}
