import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { MapPin } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { KV, TimeAgo } from "@/components/crm/common";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { useMe } from "@/hooks/use-me";
import { useOrgSettings } from "@/hooks/use-directory";
import { getPositionAsync } from "@/lib/geolocation";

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
  const last = useQuery({
    queryKey: ["locations", "mine"],
    queryFn: async () => {
      const { data } = await supabase
        .from("employee_locations")
        .select("recorded_at, accuracy_m")
        .eq("user_id", me.id)
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return data;
    },
  });

  async function setSharing(on: boolean) {
    setBusy(true);
    try {
      if (on) {
        if (!navigator.geolocation) throw new Error("This browser can't share location");
        const pos = await getPositionAsync();
        const { error } = await supabase
          .from("profiles")
          .update({ location_sharing: true })
          .eq("id", me.id);
        if (error) throw error;
        const { error: e2 } = await supabase.from("employee_locations").insert({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy_m: pos.coords.accuracy,
          user_id: me.id,
          organization_id: me.profile.organization_id,
        });
        if (e2) throw e2;
        toast.success("Location sharing on");
      } else {
        const { error } = await supabase
          .from("profiles")
          .update({ location_sharing: false })
          .eq("id", me.id);
        if (error) throw error;
        toast.success("Location sharing off");
      }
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
        <div className="rounded-xl border bg-card p-5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
            <div>
              <p className="flex items-center gap-2 font-semibold">
                <MapPin className="size-4 text-primary" /> Share my location
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                While this is on and SIMEX CRM is open in this browser, your position is sent about
                every {org?.settings?.location_update_seconds ?? 60} seconds when you move. Nothing
                is sent once you close the tab, and browsers don't track location in the background.
                You, your team managers, and developers/admins can see it.
              </p>
            </div>
            <Switch
              checked={me.profile.location_sharing}
              disabled={busy}
              onCheckedChange={setSharing}
              aria-label="Share my location"
            />
          </div>
          <dl className="mt-4">
            <KV label="Last sent">
              {last.data ? <TimeAgo date={last.data.recorded_at} /> : "Never"}
            </KV>
            {last.data?.accuracy_m != null && (
              <KV label="Accuracy">±{Math.round(last.data.accuracy_m)} m</KV>
            )}
            <KV label="Marked stale after">
              {org?.settings?.location_stale_minutes ?? 15} minutes without updates
            </KV>
          </dl>
        </div>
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
