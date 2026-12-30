import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ClientOnly } from "@tanstack/react-router";
import { Crosshair, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AddressAutocomplete } from "./address-autocomplete";
import { useOrgSettings } from "@/hooks/use-directory";
import { getPosition, locationErrorMessage } from "@/lib/geolocation";
import { plusCodeForPoint, type LocationPoint } from "@/lib/plus-code";
import type { CrmMapHandle, MapLead } from "@/components/map/types";

const CrmMap = lazy(() => import("@/components/map/crm-map"));
const noLayers = { leads: true, employees: false, territories: false, activities: false };
const empty: [] = [];

/** The map is an internal view of the original form dialog, not another modal. */
export function LeadLocationPicker({
  address,
  point,
  onConfirm,
  onCancel,
}: {
  address: string;
  point: LocationPoint | null;
  onConfirm: (point: LocationPoint, address: string) => void;
  onCancel: () => void;
}) {
  const { data: org } = useOrgSettings();
  const [draftAddress, setDraftAddress] = useState(address);
  const [draftPoint, setDraftPoint] = useState(point);
  const [gps, setGps] = useState(false);
  const [error, setError] = useState("");
  const map = useRef<CrmMapHandle>(null);
  const request = useRef(0);
  const [center] = useState<[number, number]>(() => [
    point?.lat ?? org?.settings?.map_center_lat ?? 23.8103,
    point?.lng ?? org?.settings?.map_center_lng ?? 90.4125,
  ]);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const markers = useMemo<MapLead[]>(
    () =>
      draftPoint
        ? [
            {
              id: "draft-location",
              name: "Selected location",
              lat: draftPoint.lat,
              lng: draftPoint.lng,
              status: "new",
              priority: "normal",
            },
          ]
        : [],
    [draftPoint],
  );
  function choose(next: LocationPoint, move = false) {
    request.current++;
    setGps(false);
    setError("");
    setDraftPoint(next);
    if (move) map.current?.flyTo(next.lat, next.lng, 16);
  }
  function locate() {
    const id = ++request.current;
    setGps(true);
    setError("");
    getPosition(
      (position) => {
        if (id === request.current)
          choose({ lat: position.coords.latitude, lng: position.coords.longitude }, true);
      },
      (failure) => {
        if (id === request.current) {
          setGps(false);
          setError(locationErrorMessage(failure));
        }
      },
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="lead-location-picker">
      <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6">
        <AddressAutocomplete
          value={draftAddress}
          onChange={setDraftAddress}
          bias={{ lat: center[0], lng: center[1] }}
          onSelect={(suggestion) => {
            setDraftAddress(suggestion.address);
            choose({ lat: suggestion.latitude, lng: suggestion.longitude }, true);
          }}
        />
        <div
          className="relative isolate h-[clamp(180px,41dvh,360px)] min-w-0 overflow-hidden rounded-lg border"
          data-testid="location-picker-map"
        >
          <ClientOnly fallback={<div className="p-3 text-sm">Loading map…</div>}>
            <Suspense fallback={<div className="p-3 text-sm">Loading map…</div>}>
              <CrmMap
                ref={map}
                mode="pick"
                center={center}
                zoom={point ? 16 : 12}
                tileUrl={
                  org?.settings?.map_tile_url ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                }
                attribution={
                  org?.settings?.map_tile_attribution ?? "&copy; OpenStreetMap contributors"
                }
                leads={markers}
                selectedLeadId="draft-location"
                employees={empty}
                activities={empty}
                territories={empty}
                layers={noLayers}
                onPick={(lat, lng) => choose({ lat, lng })}
              />
            </Suspense>
          </ClientOnly>
          <div className="absolute left-2 top-2 z-[500] grid gap-1">
            <Button
              type="button"
              size="icon"
              variant="secondary"
              aria-label="Zoom location map in"
              onClick={() => map.current?.zoomIn()}
            >
              <Plus />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="secondary"
              aria-label="Zoom location map out"
              onClick={() => map.current?.zoomOut()}
            >
              <Minus />
            </Button>
          </div>
        </div>
        <p className="text-sm break-words text-muted-foreground">
          {draftPoint
            ? `Selected: ${plusCodeForPoint(draftPoint)}`
            : "Tap the map or select an address to place the pin."}
        </p>
        <Button type="button" variant="outline" disabled={gps} onClick={locate}>
          <Crosshair />
          {gps ? "Finding location…" : "Use current location"}
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Back
        </Button>
        <Button
          type="button"
          disabled={!draftPoint || gps}
          onClick={() => draftPoint && onConfirm(draftPoint, draftAddress)}
        >
          Confirm location
        </Button>
      </div>
    </div>
  );
}
