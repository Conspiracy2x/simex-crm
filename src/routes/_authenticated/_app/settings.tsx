import { AttendanceSettings } from "@/components/crm/attendance-workspace";
import { officeSettingsOptions } from "@/lib/office-attendance";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { MapPin } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { KV, TimeAgo } from "@/components/crm/common";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";
import { useOrgSettings } from "@/hooks/use-directory";
import { locationStatusKey, useTrackingSettings } from "@/hooks/use-location-sharing";
import { crmRpc, crmTable, dhakaTime } from "@/lib/customer-workflows";
import { TravelHistory } from "@/components/crm/travel-history";
import { CustomerVisits, FormField } from "@/components/crm/customer-workspace";
import { WorkflowSettings } from "@/components/crm/workflow-settings";
import { Input } from "@/components/ui/input";
import {
  LOCATION_RETRY_EVENT,
  trackingPermissionHelp,
  type TrackingStatus,
} from "@/lib/live-location";

export const Route = createFileRoute("/_authenticated/_app/settings")({
  head: () => ({
    meta: [
      { title: "Settings · SIMEX CRM" },
      { name: "description", content: "Personal settings including location sharing." },
      { property: "og:title", content: "Settings · SIMEX CRM" },
      { property: "og:description", content: "Personal settings including location sharing." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Settings,
});

function Settings() {
  const me = useMe();
  const qc = useQueryClient();
  const { data: org } = useOrgSettings();
  const [busy, setBusy] = useState(false);
  const tracking = useTrackingSettings();
  const office = useQuery(officeSettingsOptions(me.profile.organization_id));
  const [preferred, setPreferred] = useState(
    (me.profile as { preferred_display_name?: string | null }).preferred_display_name ?? "",
  );
  async function savePreferred() {
    try {
      await crmRpc("crm_set_preferred_display_name", { _name: preferred });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["me"] }),
        qc.invalidateQueries({ queryKey: ["people"] }),
      ]);
      toast.success("Preferred map name saved");
    } catch (e) {
      toast.error((e as Error).message);
    }
  }
  const { data: trackingStatus } = useQuery<TrackingStatus>({
    queryKey: locationStatusKey(me.id),
    enabled: false,
  });
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const last = useQuery({
    queryKey: ["locations", "mine", me.id],
    enabled: me.profile.location_sharing,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_latest_locations")
        .select("recorded_at, accuracy_m")
        .eq("user_id", me.id)
        .maybeSingle();
      if (error) throw error;
      return data as { recorded_at: string; accuracy_m: number } | null;
    },
  });
  const staleMinutes = org?.settings?.location_stale_minutes ?? 15;
  const lastShared = Math.max(
    trackingStatus?.sharedAt ?? 0,
    last.data ? Date.parse(last.data.recorded_at) : 0,
  );
  const stale = !!lastShared && now - lastShared > staleMinutes * 60_000;
  const accuracy = trackingStatus?.accuracy ?? last.data?.accuracy_m;
  const showHelp = trackingStatus?.permissionDenied && typeof window !== "undefined";

  async function setSharing(on: boolean) {
    setBusy(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ location_sharing: on })
        .eq("id", me.id);
      if (error) throw error;
      toast.success(
        on ? "Location sharing enabled during company working hours" : "Location sharing off",
      );
      for (const k of ["me", "locations", "people"]) void qc.invalidateQueries({ queryKey: [k] });
    } catch (e) {
      toast.error(
        e instanceof Error
          ? e.message
          : ((e as { message?: string }).message ?? "Could not update sharing"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Settings" />
      <PageBody className="max-w-3xl space-y-6">
        {me.isAdmin && <WorkflowSettings />}
        <section className="rounded-xl border bg-card p-4 space-y-2">
          <h2 className="font-semibold">Map profile name</h2>
          <FormField label="Preferred given name (optional)">
            <Input
              value={preferred}
              maxLength={40}
              onChange={(e) => setPreferred(e.target.value)}
              placeholder="Use first name by default"
            />
          </FormField>
          <p className="text-xs text-muted-foreground">
            Your full name remains unchanged in reports and member profiles.
          </p>
          <Button variant="outline" onClick={() => void savePreferred()}>
            Save map name
          </Button>
        </section>
        {me.isAdmin && <AttendanceSettings />}
        <div className="rounded-xl border bg-card p-5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
            <div>
              <p className="flex items-center gap-2 font-semibold">
                <MapPin className="size-4 text-primary" /> Share my location
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                SIMEX CRM collects your location during company working hours while this page can
                access GPS. Mobile browsers can pause updates in the background.
                {office.data?.enabled &&
                  (office.data.early_minutes > 0 || office.data.late_minutes > 0) && (
                    <span className="block mt-2">
                      Office attendance may use your authorized location for up to{" "}
                      {office.data.early_minutes} minutes before work and {office.data.late_minutes}{" "}
                      minutes after work. Extended detection stops after attendance is confirmed or
                      the window ends. You can turn sharing off at any time.
                    </span>
                  )}
              </p>
            </div>
            <Switch
              checked={me.profile.location_sharing}
              disabled={busy}
              onCheckedChange={setSharing}
              aria-label="Share my location"
            />
          </div>
          <p className="mt-3 text-sm" role="status">
            {me.profile.location_sharing
              ? (trackingStatus?.message ?? "Checking tracking status…")
              : "Location sharing disabled"}
          </p>
          {me.profile.location_sharing && (
            <>
              {showHelp && (
                <p className="mt-2 text-sm text-muted-foreground">
                  {trackingPermissionHelp(navigator.userAgent, window.self !== window.top)}
                </p>
              )}
              <Button
                className="mt-3"
                size="sm"
                variant="outline"
                disabled={busy || !tracking.data}
                onClick={() => window.dispatchEvent(new Event(LOCATION_RETRY_EVENT))}
              >
                Retry Location
              </Button>
              <dl className="mt-4">
                <KV label="Last location acquisition">
                  {trackingStatus?.acquiredAt
                    ? dhakaTime(new Date(trackingStatus.acquiredAt).toISOString(), true)
                    : "None this session"}
                </KV>
                <KV label="Last server update">
                  {lastShared ? (
                    <TimeAgo date={new Date(lastShared).toISOString()} />
                  ) : last.isError ? (
                    "Unavailable"
                  ) : (
                    "No location shared"
                  )}
                </KV>
                <KV label="Shared location">
                  {stale ? "Stale" : lastShared ? "Recent" : "Unavailable"}
                </KV>
                {accuracy != null && <KV label="Reported accuracy">±{Math.round(accuracy)} m</KV>}
              </dl>
            </>
          )}
        </div>
        <div className="rounded-xl border bg-card p-5">
          <TravelHistory userId={me.id} />
        </div>
        <div className="space-y-2 rounded-xl border bg-card p-5">
          <h2 className="font-semibold">Visit suggestions</h2>
          <CustomerVisits canRecord={false} />
        </div>
        {me.isOwner && tracking.data && (
          <form
            className="grid gap-3 rounded-xl border bg-card p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              try {
                await crmRpc("crm_set_tracking_settings", {
                  _data: {
                    ...Object.fromEntries(f),
                    working_days: f.getAll("working_days").map(Number),
                  },
                });
                await qc.invalidateQueries({ queryKey: ["crm-tracking-settings"] });
                toast.success("Tracking schedule saved");
              } catch (e) {
                toast.error((e as Error).message);
              }
            }}
          >
            <h2 className="font-semibold">Company tracking schedule</h2>
            <fieldset className="flex flex-wrap gap-3 text-sm">
              <legend>Working days in Asia/Dhaka</legend>
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
                <label key={day}>
                  <input
                    type="checkbox"
                    name="working_days"
                    value={i}
                    defaultChecked={tracking.data!.working_days.includes(i)}
                  />{" "}
                  {day}
                </label>
              ))}
            </fieldset>
            <div className="grid grid-cols-2 gap-2">
              <FormField label="Start time">
                <Input
                  name="starts_at"
                  type="time"
                  defaultValue={tracking.data.starts_at.slice(0, 5)}
                  required
                />
              </FormField>
              <FormField label="End time">
                <Input
                  name="ends_at"
                  type="time"
                  defaultValue={tracking.data.ends_at.slice(0, 5)}
                  required
                />
              </FormField>
              {(
                [
                  ["moving_seconds", "Moving target in seconds"],
                  ["stationary_seconds", "Stationary target in seconds"],
                  ["idle_seconds", "Extended stationary target in seconds"],
                  ["stop_minutes", "Minimum stop in minutes"],
                  ["customer_radius_m", "Customer radius in meters"],
                ] as const
              ).map(([name, label]) => (
                <FormField key={name} label={label}>
                  <Input
                    name={name}
                    type="number"
                    min="1"
                    defaultValue={tracking.data![name]}
                    required
                  />
                </FormField>
              ))}
            </div>
            <Button type="submit">Save schedule</Button>
          </form>
        )}
        <div className="rounded-xl border bg-card p-5">
          <p className="font-semibold">Map</p>
          <dl className="mt-2">
            <KV label="Tile source">
              <span className="break-all font-mono text-xs">{org?.settings?.map_tile_url}</span>
            </KV>
            <KV label="Default view">
              {org?.settings?.map_center_lat}, {org?.settings?.map_center_lng} · zoom{" "}
              {org?.settings?.map_default_zoom}
            </KV>
          </dl>
          {me.isAdmin && (
            <Button asChild variant="outline" className="mt-3">
              <Link to="/organization">Organization settings</Link>
            </Button>
          )}
        </div>
      </PageBody>
    </div>
  );
}
