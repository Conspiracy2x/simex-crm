import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { lookupStopArea } from "@/lib/address-search";
import {
  analyzeTravel,
  crmTable,
  dhakaDate,
  dhakaTime,
  type CustomerVisit,
  type Point,
} from "@/lib/customer-workflows";
import { useTrackingSettings } from "@/hooks/use-location-sharing";

type TravelVisit = CustomerVisit & {
  crm_customer_locations?: { name: string } | null;
  leads?: { name: string; company_name: string | null } | null;
};

function StopArea({ point, subject }: { point: Point; subject: string }) {
  const [enabled, setEnabled] = useState(false);
  const lat = point.latitude.toFixed(2);
  const lng = point.longitude.toFixed(2);
  const q = useQuery({
    queryKey: ["locations", "stop-area", subject, lat, lng],
    enabled,
    staleTime: 30 * 60000,
    gcTime: 30 * 60000,
    retry: false,
    queryFn: ({ signal }) => lookupStopArea(lat, lng, signal),
  });
  return (
    <div className="text-xs text-muted-foreground">
      {!enabled && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-6 px-1 text-xs"
          onClick={() => setEnabled(true)}
        >
          Find approximate area with Photon
        </Button>
      )}
      {enabled &&
        (q.isLoading ? "Finding approximate area…" : (q.data ?? "Approximate area unavailable"))}
    </div>
  );
}

export type MapTravel = ReturnType<typeof analyzeTravel>;

export function TravelHistory({
  userId,
  onShow,
  showHeading = true,
}: {
  userId: string;
  showHeading?: boolean;
  onShow?: ((route: MapTravel | null) => void) | undefined;
}) {
  const [date, setDate] = useState(dhakaDate);
  const [requested, setRequested] = useState<string | null>(null);
  const { data: config } = useTrackingSettings();
  const q = useQuery({
    queryKey: ["locations", "history", userId, requested],
    enabled: !!requested,
    queryFn: async ({ signal }) => {
      const from = new Date(`${requested}T00:00:00+06:00`);
      const to = new Date(from.getTime() + 86400000);
      const points: Point[] = [];
      for (let offset = 0; ; offset += 400) {
        const { data, error } = await crmTable("employee_locations")
          .select("latitude,longitude,recorded_at,accuracy_m,tracking_gap_before")
          .eq("user_id", userId)
          .gte("recorded_at", from.toISOString())
          .lt("recorded_at", to.toISOString())
          .order("recorded_at")
          .order("id")
          .range(offset, offset + 399)
          .abortSignal(signal);
        if (error) throw error;
        points.push(...((data ?? []) as Point[]));
        if (!data || data.length < 400) break;
      }
      const { data, error } = await crmTable("crm_customer_visits")
        .select("*,crm_customer_locations(name),leads(name,company_name)")
        .eq("employee_id", userId)
        .eq("status", "confirmed")
        .gte("arrived_at", from.toISOString())
        .lt("arrived_at", to.toISOString())
        .order("arrived_at")
        .abortSignal(signal);
      if (error) throw error;
      return { points, visits: (data ?? []) as TravelVisit[] };
    },
  });
  // Stationary history is intentionally sparse. Twenty minutes is the upper limit before drawing a route gap.
  const travel = useMemo(
    () =>
      q.data && !q.isError ? analyzeTravel(q.data.points, config?.stop_minutes ?? 5, 20) : null,
    [q.data, q.isError, config?.stop_minutes],
  );
  useEffect(() => {
    onShow?.(travel);
  }, [travel, onShow]);
  return (
    <section className="space-y-2 text-sm">
      {showHeading && <h3 className="font-semibold">Travel history</h3>}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setRequested(date);
        }}
      >
        <Input
          className="max-w-44"
          type="date"
          max={dhakaDate()}
          aria-label="Travel date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setRequested(null);
          }}
          required
        />
        <Button size="sm" type="submit">
          Load travel
        </Button>
      </form>
      {q.isLoading && <p>Loading travel history…</p>}
      {q.isError && (
        <p role="alert" className="text-destructive">
          {q.error.message}
        </p>
      )}
      {travel && (
        <>
          <p>
            {(travel.distance / 1000).toFixed(2)} km estimated · {q.data?.visits.length ?? 0}{" "}
            confirmed visits
          </p>
          {!q.data?.points.length && <p>No GPS readings for this date.</p>}
          {travel.segments.length > 1 && (
            <p className="text-muted-foreground">
              {travel.segments.length - 1} gaps in GPS availability.
            </p>
          )}
          <ol className="space-y-1">
            {[
              ...travel.stops.map((stop, i) => ({
                at: stop.point.recorded_at,
                label: `Stop ${i + 1} · Estimated arrival ${dhakaTime(stop.point.recorded_at)} · Estimated departure ${dhakaTime(stop.endedAt)} · ${Math.round(stop.minutes)} min observed`,
                position: stop.point,
              })),
              ...travel.segments.slice(1).flatMap((segment, i) => {
                const start = travel.segments[i]?.at(-1),
                  end = segment[0];
                return start && end
                  ? [
                      {
                        at: start.recorded_at,
                        label: `GPS gap until ${dhakaTime(end.recorded_at)}`,
                        position: null,
                      },
                    ]
                  : [];
              }),
              ...(q.data?.visits ?? []).map((v) => ({
                at: v.arrived_at,
                label: `Confirmed visit · ${v.leads?.company_name?.trim() || v.leads?.name || "Customer"}${v.crm_customer_locations?.name ? ` · ${v.crm_customer_locations.name}` : ""}${v.purpose ? ` · ${v.purpose}` : ""}${v.departed_at ? ` · ${dhakaTime(v.departed_at)}` : ""}`,
                position: null,
              })),
            ]
              .sort((a, b) => a.at.localeCompare(b.at))
              .map((row, i) => (
                <li key={i} className="rounded border px-2 py-1">
                  {!row.position && `${dhakaTime(row.at)} · `}
                  {row.label}
                  {row.position && <StopArea point={row.position} subject={userId} />}
                </li>
              ))}
          </ol>
        </>
      )}
    </section>
  );
}
