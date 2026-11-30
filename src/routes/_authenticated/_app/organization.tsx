import { AttendanceSettings } from "@/components/crm/attendance-workspace";
import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Loading } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useMe } from "@/hooks/use-me";
import { useOrgSettings } from "@/hooks/use-directory";

export const Route = createFileRoute("/_authenticated/_app/organization")({
  head: () => ({
    meta: [
      { title: "Organization settings · SIMEX CRM" },
      { name: "description", content: "Organization name, map tiles and location-sharing rules." },
      { property: "og:title", content: "Organization settings · SIMEX CRM" },
      { property: "og:description", content: "Organization name, map tiles and location-sharing rules." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Organization,
});

const schema = z.object({
  name: z.string().trim().min(2, "Organization name is too short"),
  location_stale_minutes: z.coerce.number().int().min(1).max(1440),
  location_update_seconds: z.coerce.number().int().min(15).max(3600),
  map_tile_url: z.string().trim().regex(/^https:\/\/.+\{z\}.+\{x\}.+\{y\}/, "Use an https tile URL with {z}, {x} and {y}"),
  map_tile_attribution: z.string().trim().min(3, "Attribution is required by most tile providers"),
  map_center_lat: z.coerce.number().min(-90).max(90),
  map_center_lng: z.coerce.number().min(-180).max(180),
  map_default_zoom: z.coerce.number().int().min(1).max(19),
});

function Organization() {
  const me = useMe();
  const qc = useQueryClient();
  const { data, isLoading } = useOrgSettings();
  const [f, setF] = useState<Record<string, string>>({});
  const [grantDeveloper, setGrantDeveloper] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!data?.settings || !data.org) return;
    const s = data.settings;
    setF({
      name: data.org.name, location_stale_minutes: String(s.location_stale_minutes), location_update_seconds: String(s.location_update_seconds),
      map_tile_url: s.map_tile_url, map_tile_attribution: s.map_tile_attribution, map_center_lat: String(s.map_center_lat),
      map_center_lng: String(s.map_center_lng), map_default_zoom: String(s.map_default_zoom),
    });
    setGrantDeveloper(s.admins_can_grant_owner);
  }, [data]);
  if (!me.isAdmin) return <NoAccess />;
  if (isLoading || !data?.org) return <Loading />;

  async function save() {
    const parsed = schema.safeParse(f);
    if (!parsed.success) return void toast.error(parsed.error.issues[0]?.message ?? "Check the values");
    const { name, ...settings } = parsed.data;
    setBusy(true);
    const r1 = await supabase.from("organizations").update({ name }).eq("id", data!.org!.id);
    const r2 = await supabase.from("organization_settings").update({ ...settings, ...(me.isOwner ? { admins_can_grant_owner: grantDeveloper } : {}) }).eq("organization_id", data!.org!.id);
    setBusy(false);
    const err = r1.error ?? r2.error;
    if (err) return void toast.error(err.message);
    toast.success("Organization settings saved");
    void qc.invalidateQueries({ queryKey: ["org-settings"] });
  }
  const field = (k: string, label: string, hint?: string, type = "text") => (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Input type={type} value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
  return (
    <div>
      <PageHeader title="Organization settings" description="Changes are recorded in the audit log." actions={<Button onClick={save} disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save changes</Button>} />
      <PageBody className="grid max-w-4xl gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border bg-card p-5">
          <p className="font-semibold">Organization</p>
          {field("name", "Name")}
          <p className="pt-2 font-semibold">Location sharing</p>
          {field("location_update_seconds", "Update interval (seconds)", "How often a sharing browser sends its position (15–3600).", "number")}
          {field("location_stale_minutes", "Stale after (minutes)", "Positions older than this show as stale on the map.", "number")}
          <AttendanceSettings/>
          <p className="pt-2 font-semibold">Developer role</p>
          <label className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
            <span>Allow admins to grant the Developer role{!me.isOwner && <span className="block text-xs text-muted-foreground">Only the Developer can change this.</span>}</span>
            <Switch checked={grantDeveloper} onCheckedChange={setGrantDeveloper} disabled={!me.isOwner} />
          </label>
        </div>
        <div className="space-y-4 rounded-xl border bg-card p-5">
          <p className="font-semibold">Map</p>
          {field("map_tile_url", "Tile URL", "Any XYZ raster tile source. OpenStreetMap's public server has a fair-use policy; switch to a dedicated provider for heavy use.")}
          {field("map_tile_attribution", "Attribution")}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {field("map_center_lat", "Center latitude", undefined, "number")}
            {field("map_center_lng", "Center longitude", undefined, "number")}
            {field("map_default_zoom", "Zoom", undefined, "number")}
          </div>
        </div>
      </PageBody>
    </div>
  );
}
