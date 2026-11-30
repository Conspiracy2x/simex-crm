// Browser-only module: import it with React.lazy behind <ClientOnly>, never statically from a route.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import L from "leaflet";
import "leaflet.markercluster";
import "@geoman-io/leaflet-geoman-free";
import { statusMeta } from "@/lib/crm";
import type { CrmMapHandle, CrmMapProps } from "./types";
import { getPosition, locationErrorMessage } from "@/lib/geolocation";

const PRIORITY_MARK: Record<string, string> = { low: "", normal: "", high: "!", urgent: "!!" };

function leadIcon(
  status: CrmMapProps["leads"][number]["status"],
  priority: string,
  selected: boolean,
) {
  const color = statusMeta(status).color;
  return L.divIcon({
    className: "",
    html: `<div class="simex-pin${selected ? " is-selected" : ""}" style="background:${color}"><span>${PRIORITY_MARK[priority] ?? ""}</span></div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 26],
  });
}

const CrmMap = forwardRef<CrmMapHandle, CrmMapProps>(function CrmMap(props, ref) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const cluster = useRef<L.MarkerClusterGroup | null>(null);
  const leadMarkers = useRef(new Map<string, L.Marker>());
  const terrLayer = useRef<L.LayerGroup | null>(null);
  const empLayer = useRef<L.LayerGroup | null>(null);
  const actLayer = useRef<L.LayerGroup | null>(null);
  const taskLayer = useRef<L.MarkerClusterGroup | null>(null);
  const meLayer = useRef<L.LayerGroup | null>(null);
  const editLayer = useRef<L.Polygon | null>(null);
  const previewLayer = useRef<L.GeoJSON | null>(null);
  const cb = useRef(props);
  cb.current = props;

  // init
  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, {
      zoomControl: false,
      attributionControl: true,
      preferCanvas: false,
    }).setView(props.center, props.zoom);
    tiles.current = L.tileLayer(props.tileUrl, {
      attribution: props.attribution,
      maxZoom: 19,
    }).addTo(m);
    cluster.current = L.markerClusterGroup({
      showCoverageOnHover: false,
      maxClusterRadius: 48,
      spiderfyOnMaxZoom: false,
      zoomToBoundsOnClick: false,
    });
    // Clusters: in pick mode a click places the point; otherwise zoom in, or fan out at max zoom.
    cluster.current.on("clusterclick", (ev: L.LeafletEvent) => {
      const e = ev as L.LeafletMouseEvent & { layer: L.MarkerCluster };
      if (cb.current.mode === "pick") return cb.current.onPick?.(e.latlng.lat, e.latlng.lng);
      if (cb.current.mode !== "browse") return;
      const target = m.getBoundsZoom(e.layer.getBounds());
      if (m.getZoom() >= m.getMaxZoom() || target <= m.getZoom()) e.layer.spiderfy();
      else e.layer.zoomToBounds({ padding: [20, 20] });
    });
    terrLayer.current = L.layerGroup();
    empLayer.current = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 35 });
    taskLayer.current = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 35 });
    actLayer.current = L.layerGroup();
    meLayer.current = L.layerGroup().addTo(m);
    m.on("click", (e: L.LeafletMouseEvent) => {
      if (cb.current.mode === "pick") cb.current.onPick?.(e.latlng.lat, e.latlng.lng);
    });
    m.on("pm:create", (e: { layer: L.Layer }) => {
      const layer = e.layer as L.Polygon;
      const gj = layer.toGeoJSON();
      m.removeLayer(layer);
      cb.current.onDrawn?.(gj.geometry);
    });
    m.pm.setGlobalOptions({ allowSelfIntersection: false, snappable: true });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      leadMarkers.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    tiles.current?.setUrl(props.tileUrl);
    if (tiles.current) tiles.current.options.attribution = props.attribution;
  }, [props.tileUrl, props.attribution]);

  // layer visibility
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const toggle = (layer: L.Layer | null, on: boolean) => {
      if (!layer) return;
      if (on && !m.hasLayer(layer)) m.addLayer(layer);
      if (!on && m.hasLayer(layer)) m.removeLayer(layer);
    };
    toggle(cluster.current, props.layers.leads);
    toggle(terrLayer.current, props.layers.territories);
    toggle(empLayer.current, props.layers.employees || !!props.layers.managers);
    toggle(taskLayer.current, !!props.layers.tasks || !!props.layers.siteVisits);
    toggle(actLayer.current, props.layers.activities);
  }, [
    props.layers.leads,
    props.layers.territories,
    props.layers.employees,
    props.layers.managers,
    props.layers.tasks,
    props.layers.siteVisits,
    props.layers.activities,
  ]);

  // leads
  useEffect(() => {
    const c = cluster.current;
    if (!c) return;
    c.clearLayers();
    leadMarkers.current.clear();
    const markers = props.leads.map((l) => {
      const mk = L.marker([l.lat, l.lng], {
        icon: leadIcon(l.status, l.priority, l.id === props.selectedLeadId),
        title: l.name,
        keyboard: true,
      });
      mk.bindTooltip(textTip(l.name), { direction: "top", offset: [0, -24] });
      mk.on("click", (e: L.LeafletMouseEvent) => {
        if (cb.current.mode === "pick") return cb.current.onPick?.(e.latlng.lat, e.latlng.lng);
        if (cb.current.mode === "browse") cb.current.onLeadClick?.(l.id);
      });
      leadMarkers.current.set(l.id, mk);
      return mk;
    });
    c.addLayers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.leads]);

  // selection highlight without rebuilding clusters
  const prevSel = useRef<string | null>(null);
  useEffect(() => {
    const byId = new Map(props.leads.map((l) => [l.id, l]));
    for (const id of [prevSel.current, props.selectedLeadId ?? null]) {
      if (!id) continue;
      const mk = leadMarkers.current.get(id);
      const l = byId.get(id);
      if (mk && l) mk.setIcon(leadIcon(l.status, l.priority, id === props.selectedLeadId));
    }
    prevSel.current = props.selectedLeadId ?? null;
  }, [props.selectedLeadId, props.leads]);

  // territories
  useEffect(() => {
    const g = terrLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const t of props.territories) {
      try {
        const hl = t.id === props.highlightedTerritoryId;
        const layer = L.geoJSON(
          t.geojson as GeoJSON.GeoJsonObject,
          {
            style: {
              color: t.color,
              weight: hl ? 3 : 1.5,
              fillColor: t.color,
              fillOpacity: hl ? 0.22 : t.status === "active" ? 0.1 : 0.04,
              dashArray: t.status === "active" ? undefined : "4 4",
            },
            pmIgnore: true,
          } as L.GeoJSONOptions,
        );
        layer.bindTooltip(textTip(t.name), { sticky: true });
        layer.on("click", (e) => {
          // Only browse mode treats a territory click as "select"; in pick/draw/edit the click must reach the map.
          if (cb.current.mode !== "browse") return;
          L.DomEvent.stopPropagation(e);
          cb.current.onTerritoryClick?.(t.id);
        });
        g.addLayer(layer);
      } catch {
        /* skip invalid geometry */
      }
    }
  }, [props.territories, props.highlightedTerritoryId]);

  // employees
  useEffect(() => {
    const g = empLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const e of props.employees) {
      const mk = L.marker([e.lat, e.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div class="simex-emp zone-${e.zone ?? "none"}${e.stale ? " is-stale" : ""}">${e.role === "manager" ? "♛" : escapeHtml(e.initials)}</div>`,
          iconSize: [30, 30],
          iconAnchor: [15, 15],
        }),
        zIndexOffset: 1000,
      });
      mk.bindTooltip(
        textTip(
          `${e.role === "manager" ? "Manager: " : "Employee: "}${e.name}${e.stale ? " (stale)" : ""}`,
        ),
        { direction: "top", offset: [0, -14] },
      );
      mk.on("click", (ev: L.LeafletMouseEvent) => {
        if (cb.current.mode === "pick") return cb.current.onPick?.(ev.latlng.lat, ev.latlng.lng);
        if (cb.current.mode === "browse") cb.current.onEmployeeClick?.(e.id);
      });
      g.addLayer(mk);
      if (e.accuracy && e.accuracy < 2000)
        g.addLayer(L.circle([e.lat, e.lng], { radius: e.accuracy, weight: 0, fillOpacity: 0.08 }));
    }
  }, [props.employees]);

  useEffect(() => {
    const g = taskLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const t of props.tasks ?? []) {
      const marker = L.marker([t.lat, t.lng], {
        icon: L.divIcon({
          className: "",
          html: `<div class="simex-task${t.kind === "site_visit" ? " is-visit" : ""}">${t.kind === "site_visit" ? "◉" : "▣"}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
        title: t.label,
      });
      marker.bindTooltip(textTip(t.label));
      marker.on("click", () => {
        if (cb.current.mode === "browse") cb.current.onTaskClick?.(t.id);
      });
      g.addLayer(marker);
    }
  }, [props.tasks]);
  // activities
  useEffect(() => {
    const g = actLayer.current;
    if (!g) return;
    g.clearLayers();
    for (const a of props.activities) {
      const c = L.circleMarker([a.lat, a.lng], {
        radius: 6,
        weight: 2,
        color: "#ffffff",
        fillColor: "#0ea5e9",
        fillOpacity: 0.9,
      });
      c.bindTooltip(textTip(a.label));
      c.on("click", (e: L.LeafletMouseEvent) => {
        if (cb.current.mode === "pick") return cb.current.onPick?.(e.latlng.lat, e.latlng.lng);
        if (cb.current.mode === "browse") cb.current.onLeadClick?.(a.leadId);
      });
      g.addLayer(c);
    }
  }, [props.activities]);

  // modes: pick cursor, draw, edit
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.getContainer().style.cursor = props.mode === "pick" ? "crosshair" : "";
    if (props.mode === "draw") {
      m.pm.enableDraw("Polygon", {
        templineStyle: { color: props.editColor ?? "#2563eb" },
        hintlineStyle: { color: props.editColor ?? "#2563eb", dashArray: "5 5" },
        pathOptions: { color: props.editColor ?? "#2563eb" },
      });
    } else {
      m.pm.disableDraw();
    }
    if (editLayer.current) {
      editLayer.current.pm.disable();
      m.removeLayer(editLayer.current);
      editLayer.current = null;
    }
    if (previewLayer.current) {
      m.removeLayer(previewLayer.current);
      previewLayer.current = null;
    }
    if (props.mode !== "edit" && props.editGeojson) {
      // Drawn but not yet saved: keep the shape visible until it is saved or discarded.
      const c = props.editColor ?? "#2563eb";
      previewLayer.current = L.geoJSON(
        props.editGeojson as GeoJSON.GeoJsonObject,
        {
          style: { color: c, weight: 3, fillColor: c, fillOpacity: 0.2, dashArray: "6 4" },
          pmIgnore: true,
        } as L.GeoJSONOptions,
      ).addTo(m);
    }
    if (props.mode === "edit" && props.editGeojson) {
      const gj = L.geoJSON(props.editGeojson as GeoJSON.GeoJsonObject);
      const first = gj.getLayers()[0] as L.Polygon | undefined;
      if (first) {
        const poly = L.polygon(first.getLatLngs() as L.LatLngExpression[][], {
          color: props.editColor ?? "#2563eb",
          weight: 3,
          fillOpacity: 0.15,
        }).addTo(m);
        poly.pm.enable({ allowSelfIntersection: false });
        editLayer.current = poly;
        m.fitBounds(poly.getBounds(), { padding: [40, 40], maxZoom: 16 });
      }
    }
  }, [props.mode, props.editGeojson, props.editColor]);

  useImperativeHandle(ref, () => ({
    flyTo: (lat, lng, zoom) =>
      map.current?.flyTo([lat, lng], zoom ?? Math.max(map.current.getZoom(), 15), {
        duration: 0.6,
      }),
    fitLeads: () => {
      const pts = cb.current.leads.map((l) => [l.lat, l.lng] as [number, number]);
      if (pts.length)
        map.current?.fitBounds(L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
    },
    zoomIn: () => map.current?.zoomIn(),
    zoomOut: () => map.current?.zoomOut(),
    invalidate: () => map.current?.invalidateSize(),
    locate: () => {
      if (!navigator.geolocation)
        return cb.current.onLocateError?.("Location is not available in this browser");
      getPosition(
        (p) => {
          const { latitude, longitude, accuracy } = p.coords;
          meLayer.current?.clearLayers();
          meLayer.current?.addLayer(
            L.circle([latitude, longitude], { radius: accuracy, weight: 1, fillOpacity: 0.08 }),
          );
          meLayer.current?.addLayer(
            L.marker([latitude, longitude], {
              icon: L.divIcon({
                className: "",
                html: '<div class="simex-me"></div>',
                iconSize: [16, 16],
                iconAnchor: [8, 8],
              }),
            }),
          );
          map.current?.flyTo([latitude, longitude], 15, { duration: 0.6 });
          cb.current.onLocated?.(latitude, longitude);
        },
        (err) => cb.current.onLocateError?.(locationErrorMessage(err)),
      );
    },
    finishDraw: () => {
      const d = map.current?.pm.Draw as unknown as
        { Polygon?: { _finishShape?: () => void } } | undefined;
      d?.Polygon?._finishShape?.();
    },
    undoPoint: () => {
      const d = map.current?.pm.Draw as unknown as
        { Polygon?: { _removeLastVertex?: () => void } } | undefined;
      d?.Polygon?._removeLastVertex?.();
    },
    getEditGeojson: () => (editLayer.current ? editLayer.current.toGeoJSON().geometry : null),
  }));

  return (
    <div ref={el} className="isolate size-full" role="application" aria-label="Interactive map" />
  );
});

function escapeHtml(v: string): string {
  return v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Tooltip content as plain text so stored names can never run as HTML. */
function textTip(text: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = text;
  return el;
}

export default CrmMap;
