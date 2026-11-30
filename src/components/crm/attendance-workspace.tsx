import { useState } from "react";
import { useSuspenseQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { LogIn, LogOut, Clock } from "lucide-react";
import { attendanceOptions, attendanceTime, localDay, workingDuration } from "@/lib/feature-data";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { useOrgSettings, usePeopleMap, personName } from "@/hooks/use-directory";
import { getPositionAsync } from "@/lib/geolocation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { PersonIdentity } from "./person-avatar";
import { Empty } from "./common";
export function AttendanceWorkspace() {
  const me = useMe();
  const qc = useQueryClient();
  const { data } = useSuspenseQuery(attendanceOptions);
  const { data: org } = useOrgSettings();
  const people = usePeopleMap();
  const tz = org?.settings?.timezone ?? "Asia/Dhaka";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [person, setPerson] = useState("all");
  const [busy, setBusy] = useState(false);
  const [withLocation, setWithLocation] = useState(false);
  const active = data.find((r) => r.user_id === me.id && !r.checked_out_at);
  async function act(action: "in" | "out") {
    setBusy(true);
    try {
      let pos: GeolocationPosition | undefined;
      if (withLocation || org?.settings?.attendance_geofence_enabled)
        pos = await getPositionAsync();
      const { error } = await supabase.rpc("record_attendance", {
        _action: action,
        ...(pos ? { _latitude: pos.coords.latitude, _longitude: pos.coords.longitude } : {}),
      });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["attendance"] });
      toast.success(action === "in" ? "Checked in" : "Checked out");
    } catch (e) {
      toast.error((e as { message: string }).message);
    } finally {
      setBusy(false);
    }
  }
  const rows = data.filter((r) => {
    const d = localDay(r.checked_in_at, tz);
    return (!from || d >= from) && (!to || d <= to) && (person === "all" || r.user_id === person);
  });
  return (
    <div className="space-y-6">
      <section className="space-y-3 border-b pb-5">
        <div className="flex flex-wrap items-center gap-3">
          <Clock className="size-5 text-primary" />
          <h2 className="font-semibold">{active ? "Checked in" : "Checked out"}</h2>
          {active && (
            <span className="text-sm text-muted-foreground">
              Since {attendanceTime(active.checked_in_at, tz)}
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Button disabled={busy || !!active} onClick={() => void act("in")}>
            <LogIn />
            Check in
          </Button>
          <Button variant="outline" disabled={busy || !active} onClick={() => void act("out")}>
            <LogOut />
            Check out
          </Button>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <Switch
            checked={withLocation || !!org?.settings?.attendance_geofence_enabled}
            disabled={!!org?.settings?.attendance_geofence_enabled || busy}
            onCheckedChange={setWithLocation}
            aria-label="Capture attendance location"
          />
          {org?.settings?.attendance_geofence_enabled
            ? "Office location verification required"
            : "Include location (optional)"}
        </label>
        <p className="text-xs text-muted-foreground">{tz}</p>
      </section>
      <div className="grid grid-cols-1 items-end gap-3 min-[380px]:grid-cols-2 sm:grid-cols-3">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="attendance-from">From</Label>
          <Input
            id="attendance-from"
            type="date"
            className="crm-date-filter h-11"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="attendance-to">To</Label>
          <Input
            id="attendance-to"
            type="date"
            className="crm-date-filter h-11"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
        {(me.isAdmin || me.isManager) && (
          <div className="space-y-1 min-[380px]:col-span-2 sm:col-span-1">
            <Label>Employee</Label>
            <Select value={person} onValueChange={setPerson}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All authorized employees</SelectItem>
                {Array.from(new Set(data.map((r) => r.user_id))).map((id) => (
                  <SelectItem key={id} value={id}>
                    {personName(people.get(id))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {rows.length === 0 ? (
        <Empty title="No attendance records" />
      ) : (
        <div className="space-y-2">
          {rows.map((r) => (
            <article
              key={r.id}
              className="grid grid-cols-2 items-start gap-4 rounded-lg border bg-card p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] [&>div:first-child]:col-span-2 lg:[&>div:first-child]:col-span-1"
            >
              <div>
                <PersonIdentity person={people.get(r.user_id)} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {localDay(r.checked_in_at, tz)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Check in</p>
                <p className="text-sm">{attendanceTime(r.checked_in_at, tz)}</p>
                {r.check_in_latitude != null && (
                  <p className="text-xs text-muted-foreground">
                    {r.check_in_latitude.toFixed(5)}, {r.check_in_longitude?.toFixed(5)}
                  </p>
                )}
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Check out</p>
                <p className="text-sm">{attendanceTime(r.checked_out_at, tz)}</p>
                {r.check_out_latitude != null && (
                  <p className="text-xs text-muted-foreground">
                    {r.check_out_latitude.toFixed(5)}, {r.check_out_longitude?.toFixed(5)}
                  </p>
                )}
              </div>
              <p className="text-sm font-medium">
                {workingDuration(r.checked_in_at, r.checked_out_at)}
                {!r.checked_out_at && <span className="block text-xs text-primary">Active</span>}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
export function AttendanceSettings() {
  const { data: org } = useOrgSettings();
  return org?.settings ? (
    <AttendanceSettingsForm key={org.settings.updated_at} settings={org.settings} />
  ) : null;
}
function AttendanceSettingsForm({
  settings: s,
}: {
  settings: NonNullable<ReturnType<typeof useOrgSettings>["data"]>["settings"];
}) {
  const qc = useQueryClient();
  const [tz, setTz] = useState(s?.timezone ?? "Asia/Dhaka");
  const [enabled, setEnabled] = useState(s?.attendance_geofence_enabled ?? false);
  const [lat, setLat] = useState(s?.office_latitude?.toString() ?? "");
  const [lng, setLng] = useState(s?.office_longitude?.toString() ?? "");
  const [radius, setRadius] = useState(s?.office_radius_m ?? 200);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const { error } = await supabase.rpc("save_attendance_settings", {
      _timezone: tz,
      _enabled: enabled,
      _radius: radius,
      ...(lat !== "" && lng !== "" ? { _latitude: Number(lat), _longitude: Number(lng) } : {}),
    });
    setBusy(false);
    if (error) return void toast.error(error.message);
    await qc.invalidateQueries({ queryKey: ["org-settings"] });
    toast.success("Attendance settings saved");
  }
  return (
    <section className="space-y-3 border-t pt-5">
      <h2 className="font-semibold">Attendance</h2>
      <div className="space-y-1">
        <Label htmlFor="org-timezone">Timezone</Label>
        <Input id="org-timezone" value={tz} onChange={(e) => setTz(e.target.value)} />
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        Verify office location
        <Switch checked={enabled} onCheckedChange={setEnabled} />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="office-lat">Office latitude</Label>
          <Input
            id="office-lat"
            type="number"
            step="any"
            min={-90}
            max={90}
            value={lat}
            onChange={(e) => setLat(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="office-lng">Office longitude</Label>
          <Input
            id="office-lng"
            type="number"
            step="any"
            min={-180}
            max={180}
            value={lng}
            onChange={(e) => setLng(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="office-radius">Radius (metres)</Label>
          <Input
            id="office-radius"
            type="number"
            min={10}
            max={10000}
            value={radius}
            onChange={(e) => setRadius(Number(e.target.value))}
          />
        </div>
      </div>
      <Button variant="outline" disabled={busy} onClick={() => void save()}>
        Save attendance settings
      </Button>
    </section>
  );
}
