// Browser-only module: import it with React.lazy behind <ClientOnly>, never statically from a route.
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import L from "leaflet";
import "leaflet.markercluster";
import "@geoman-io/leaflet-geoman-free";
import { statusMeta } from "@/lib/crm";
import type { CrmMapHandle, CrmMapProps } from "./types";
import { getPosition, locationErrorMessage } from "@/lib/geolocation";

const PRIORITY_MARK: Record<string, string> = { low: "", normal: "", high: "!", urgent: "!!" };

type PolygonDraw = {
  _enabled?: boolean;
  _markers?: unknown[];
  _hintMarker?: { _snapped?: boolean };
  _removeLastVertex?: () => void;
  _finishShape?: () => void;
};
function polygonDraw(m: L.Map | null): PolygonDraw | undefined {
  return (m?.pm.Draw as unknown as { Polygon?: PolygonDraw } | undefined)?.Polygon;
}

function leadIcon(
  status: CrmMapProps["leads"][number]["status"],
  priority: string,
  selected: boolean,
  lockedIn = false,
) {
  const color = statusMeta(status).color;
  return L.divIcon({
    className: "",
    html: `<div class="simex-pin${selected ? " is-selected" : ""}" style="background:${color}"><span>${PRIORITY_MARK[priority] ?? ""}</span>${lockedIn ? '<span class="simex-pin-lock" aria-hidden="true"><svg viewBox="0 0 16 16" width="9" height="9" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="7" width="8" height="6" rx="1"/><path d="M6 7V5a2 2 0 0 1 4 0v2"/></svg></span>' : ""}</div>`,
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
  const empLayer = useRef<L.MarkerClusterGroup | null>(null);
  const empMarkers = useRef(new Map<string, L.Marker>());
  const taskMarkers = useRef(new Map<string, L.Marker>());
  const actLayer = useRef<L.LayerGroup | null>(null);
  const taskLayer = useRef<L.MarkerClusterGroup | null>(null);
  const meLayer = useRef<L.LayerGroup | null>(null);
  const editLayer = useRef<L.Polygon | null>(null);
  const previewLayer = useRef<L.GeoJSON | null>(null);
  const cb = useRef(props);
  cb.current = props;
  // True while React wants polygon drawing; geoman may stop on its own (e.g. undoing the first
  // point), so drawend restarts it instead of leaving the page in a dead "draw" state.
  const wantsDraw = useRef(false);
  const startDraw = (m: L.Map) => {
    const color = cb.current.editColor ?? "#2563eb";
    m.pm.enableDraw("Polygon", {
      templineStyle: { color },
      hintlineStyle: { color, dashArray: "5 5" },
      pathOptions: { color },
    });
    cb.current.onDrawProgress?.(0);
  };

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
      wantsDraw.current = false;
      cb.current.onDrawn?.(gj.geometry);
    });
    m.on("pm:drawstart", (e: { workingLayer?: L.Layer }) => {
      const report = () => cb.current.onDrawProgress?.(polygonDraw(m)?._markers?.length ?? 0);
      e.workingLayer?.on("pm:vertexadded pm:vertexremoved", report);
    });
    m.on("pm:drawend", () => {
      if (!wantsDraw.current) return;
      // Defer so geoman finishes its own teardown before drawing restarts.
      setTimeout(() => {
        if (wantsDraw.current && !polygonDraw(m)?._enabled) startDraw(m);
      }, 0);
    });
    m.pm.setGlobalOptions({ allowSelfIntersection: false, snappable: true });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    const markers = leadMarkers.current;
    return () => {
      ro.disconnect();
      m.remove();
      map.current = null;
      markers.clear();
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
        icon: leadIcon(l.status, l.priority, l.id === props.selectedLeadId, l.lockedIn),
        title: l.lockedIn ? `${l.name} · Locked In` : l.name,
        keyboard: true,
      });
      mk.bindTooltip(
        textTip([l.name, l.category, l.lockedIn && "Locked In"].filter(Boolean).join(" · ")),
        {
          direction: "top",
          offset: [0, -24],
        },
      );
      mk.on("click", (e: L.LeafletMouseEvent) => {
        if (cb.current.mode === "pick") return cb.current.onPick?.(e.latlng.lat, e.latlng.lng);
        if (cb.current.mode === "browse") cb.current.onLeadClick?.(l.customerId ?? l.id);
      });
      leadMarkers.current.set(l.id, mk);
      return mk;
    });
    c.addLayers(markers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.leads]);

  useEffect(() => {
    const m = map.current;
    if (!m || !props.travel) return;
    const layer = L.layerGroup().addTo(m);
    const all: L.LatLngTuple[] = [];
    for (const segment of props.travel.segments) {
      const points = segment.map((p) => [p.latitude, p.longitude] as L.LatLngTuple);
      all.push(...points);
      if (points.length > 1)
        L.polyline(points, { color: "#1760c7", weight: 4, opacity: 0.85 }).addTo(layer);
      else if (points[0]) L.circleMarker(points[0], { radius: 4, color: "#1760c7" }).addTo(layer);
    }
    props.travel.stops.forEach(({ point }, i) => {
      const label = document.createElement("span");
      label.className =
        "flex size-6 items-center justify-center rounded-full border-2 border-white bg-blue-700 text-xs font-semibold text-white";
      label.textContent = String(i + 1);
      L.marker([point.latitude, point.longitude], {
        icon: L.divIcon({ className: "", html: label, iconAnchor: [12, 12] }),
      })
        .bindTooltip(textTip(`Estimated stop ${i + 1}`))
        .addTo(layer);
    });
    if (all.length) m.fitBounds(L.latLngBounds(all), { padding: [45, 45], maxZoom: 16 });
    return () => {
      layer.remove();
    };
  }, [props.travel]);

  // selection highlight without rebuilding clusters
  const prevSel = useRef<string | null>(null);
  useEffect(() => {
    const byId = new Map(props.leads.map((l) => [l.id, l]));
    for (const id of [prevSel.current, props.selectedLeadId ?? null]) {
      if (!id) continue;
      const mk = leadMarkers.current.get(id);
      const l = byId.get(id);
      if (mk && l)
        mk.setIcon(leadIcon(l.status, l.priority, id === props.selectedLeadId, l.lockedIn));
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
    empMarkers.current.clear();
    for (const e of props.employees) {
      const mk = L.marker([e.lat, e.lng], {
        icon: employeeIcon(e, e.id === cb.current.selectedEmployeeId),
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
      empMarkers.current.set(e.id, mk);
      if (e.accuracy && e.accuracy < 2000)
        g.addLayer(L.circle([e.lat, e.lng], { radius: e.accuracy, weight: 0, fillOpacity: 0.08 }));
    }
  }, [props.employees]);

  useEffect(() => {
    const g = taskLayer.current;
    if (!g) return;
    g.clearLayers();
    taskMarkers.current.clear();
    for (const t of props.tasks ?? []) {
      const marker = L.marker([t.lat, t.lng], {
        icon: taskIcon(t, t.id === cb.current.selectedTaskId),
        title: t.label,
      });
      marker.bindTooltip(textTip(t.label));
      marker.on("click", () => {
        if (cb.current.mode === "browse") cb.current.onTaskClick?.(t.id);
      });
      g.addLayer(marker);
      taskMarkers.current.set(t.id, marker);
    }
  }, [props.tasks]);

  // A record picked from a list must be visible even when it sits inside a cluster:
  // once the map settles, fan out the cluster that hides it.
  function reveal(group: L.MarkerClusterGroup | null, mk: L.Marker | null | undefined) {
    const m = map.current;
    if (!m || !group || !mk || !m.hasLayer(group)) return;
    const show = () => {
      if (!m.hasLayer(group) || !group.hasLayer(mk)) return;
      const parent = group.getVisibleParent(mk) as unknown;
      if (parent && parent !== mk && typeof (parent as L.MarkerCluster).spiderfy === "function")
        (parent as L.MarkerCluster).spiderfy();
    };
    // Wait for the fly-to and the cluster re-render after it; spiderfying mid-flight cancels the move.
    m.once("moveend", () => window.setTimeout(show, 350));
    window.setTimeout(show, 1600);
  }
  // Selection only swaps icons: rebuilding cluster layers would cancel a running fly-to.
  const prevEmp = useRef<string | null>(null);
  const prevTask = useRef<string | null>(null);
  useEffect(() => {
    const byId = new Map(props.employees.map((e) => [e.id, e]));
    for (const id of [prevEmp.current, props.selectedEmployeeId ?? null]) {
      const e = id ? byId.get(id) : undefined;
      if (e)
        empMarkers.current.get(e.id)?.setIcon(employeeIcon(e, e.id === props.selectedEmployeeId));
    }
    prevEmp.current = props.selectedEmployeeId ?? null;
  }, [props.selectedEmployeeId, props.employees]);
  useEffect(() => {
    const byId = new Map((props.tasks ?? []).map((t) => [t.id, t]));
    for (const id of [prevTask.current, props.selectedTaskId ?? null]) {
      const t = id ? byId.get(id) : undefined;
      if (t) taskMarkers.current.get(t.id)?.setIcon(taskIcon(t, t.id === props.selectedTaskId));
    }
    prevTask.current = props.selectedTaskId ?? null;
  }, [props.selectedTaskId, props.tasks]);
  useEffect(() => {
    if (props.selectedEmployeeId)
      reveal(empLayer.current, empMarkers.current.get(props.selectedEmployeeId));
  }, [props.selectedEmployeeId, props.employees]);
  useEffect(() => {
    if (props.selectedTaskId)
      reveal(taskLayer.current, taskMarkers.current.get(props.selectedTaskId));
  }, [props.selectedTaskId, props.tasks]);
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
    wantsDraw.current = props.mode === "draw";
    if (props.mode === "draw") startDraw(m);
    else m.pm.disableDraw();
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
    finishDraw: () => polygonDraw(map.current)?._finishShape?.(),
    undoPoint: () => {
      const m = map.current;
      const d = polygonDraw(m);
      if (!m || !d?._enabled) return;
      const count = d._markers?.length ?? 0;
      if (count === 0) return;
      if (count === 1) {
        // Geoman ends drawing when its only point is removed; restart with an empty shape instead.
        m.pm.disableDraw();
        startDraw(m);
      } else {
        d._removeLastVertex?.();
      }
      // A snap to the removed corner must not capture the next click.
      const next = polygonDraw(m);
      if (next?._hintMarker) next._hintMarker._snapped = false;
      cb.current.onDrawProgress?.(next?._markers?.length ?? 0);
    },
    fitGeojson: (geojson) => {
      try {
        const bounds = L.geoJSON(geojson as GeoJSON.GeoJsonObject).getBounds();
        if (bounds.isValid())
          map.current?.flyToBounds(bounds, { padding: [48, 48], maxZoom: 16, duration: 0.6 });
      } catch {
        /* invalid geometry: nothing to focus */
      }
    },
    getEditGeojson: () => (editLayer.current ? editLayer.current.toGeoJSON().geometry : null),
  }));

  return (
    <div ref={el} className="isolate size-full" role="application" aria-label="Interactive map" />
  );
});

function employeeIcon(e: CrmMapProps["employees"][number], selected: boolean) {
  const content = document.createElement("div");
  content.className = `simex-emp zone-${e.zone ?? "none"}${e.stale ? " is-stale" : ""}${selected ? " is-selected" : ""}`;
  content.textContent = e.initials;
  if (e.avatarUrl && /^(?:https?:\/\/|data:image\/)/i.test(e.avatarUrl)) {
    const photo = document.createElement("img");
    photo.alt = "";
    photo.referrerPolicy = "no-referrer";
    photo.onload = () => content.replaceChildren(photo);
    photo.src = e.avatarUrl;
  }
  return L.divIcon({
    className: "",
    html: content,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}
function taskIcon(t: NonNullable<CrmMapProps["tasks"]>[number], selected: boolean) {
  return L.divIcon({
    className: "",
    html: `<div class="simex-task${t.kind === "site_visit" ? " is-visit" : ""}${selected ? " is-selected" : ""}">${t.kind === "site_visit" ? "◉" : "▣"}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

/** Tooltip content as plain text so stored names can never run as HTML. */
function textTip(text: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = text;
  return el;
}

export default CrmMap;
