import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  analyzeTravel,
  crmTable,
  dhakaDate,
  dhakaTime,
  type CustomerVisit,
  type Point,
} from "@/lib/customer-workflows";
import { useTrackingSettings } from "@/hooks/use-location-sharing";

export type MapTravel = ReturnType<typeof analyzeTravel>;

export function TravelHistory({
  userId,
  onShow,
}: {
  userId: string;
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
        const { data, error } = await supabase
          .from("employee_locations")
          .select("latitude,longitude,recorded_at,accuracy_m")
          .eq("user_id", userId)
          .gte("recorded_at", from.toISOString())
          .lt("recorded_at", to.toISOString())
          .order("recorded_at")
          .order("id")
          .range(offset, offset + 399)
          .abortSignal(signal);
        if (error) throw error;
        points.push(...(data ?? []));
        if (!data || data.length < 400) break;
      }
      const { data, error } = await crmTable("crm_customer_visits")
        .select("*")
        .eq("employee_id", userId)
        .eq("status", "confirmed")
        .gte("arrived_at", from.toISOString())
        .lt("arrived_at", to.toISOString())
        .order("arrived_at")
        .abortSignal(signal);
      if (error) throw error;
      return { points, visits: (data ?? []) as CustomerVisit[] };
    },
  });
  // Stationary history is intentionally sparse. Twenty minutes is the upper limit before drawing a route gap.
  const travel = useMemo(
    () => (q.data ? analyzeTravel(q.data.points, config?.stop_minutes ?? 5, 20) : null),
    [q.data, config?.stop_minutes],
  );
  useEffect(() => {
    onShow?.(travel);
  }, [travel, onShow]);
  return (
    <section className="space-y-2 text-sm">
      <h3 className="font-semibold">Travel history</h3>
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
          onChange={(e) => setDate(e.target.value)}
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
                label: `Stop ${i + 1} · Estimated GPS stop · ${dhakaTime(stop.endedAt)} · ${Math.round(stop.minutes)} min observed`,
              })),
              ...(q.data?.visits ?? []).map((v) => ({
                at: v.arrived_at,
                label: `Confirmed visit · ${v.purpose ?? "Customer visit"}${v.departed_at ? ` · ${dhakaTime(v.departed_at)}` : ""}`,
              })),
            ]
              .sort((a, b) => a.at.localeCompare(b.at))
              .map((row, i) => (
                <li key={i} className="rounded border px-2 py-1">
                  {dhakaTime(row.at)} · {row.label}
                </li>
              ))}
          </ol>
        </>
      )}
    </section>
  );
}
