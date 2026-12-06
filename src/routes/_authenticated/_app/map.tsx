import {
  DEFAULT_MAP_LAYERS,
  DEFAULT_PRIORITY_FILTERS,
  isMemberLayerVisible,
  isTaskLayerVisible,
  matchesMapPriority,
  toggleMapCategory,
  toggleMapPriority,
  type MapCategory,
} from "@/lib/map-layer-rules";
import {
  MAP_CONTROL,
  MAP_CONTROL_ACTIVE,
  MapIconToolbar,
  type MapToolbarKey,
} from "@/components/crm/map-icon-toolbar";
import {
  MapCategoryPanel,
  type MemberRow,
  type TaskRow,
  type TerritoryRow,
} from "@/components/crm/map-category-panel";
import { TaskDialog } from "@/components/crm/task-dialog";
import { memberZone } from "@/lib/territory-zone";
import { isMemberLocationVisible } from "@/lib/member-location-visibility";
import { useLocationClock } from "@/hooks/use-location-clock";
import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import {
  Crosshair,
  Expand,
  Filter,
  Layers,
  Locate,
  Minus,
  Plus,
  RefreshCw,
  Shrink,
  MapPinPlus,
  PanelLeftClose,
  PanelLeftOpen,
  ScanSearch,
  X,
  Search,
  Crown,
  UserRound,
  CalendarCheck,
  MapPin,
  Hexagon,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useMe } from "@/hooks/use-me";
import { useOrgSettings, usePeople, useTeamsMap, personName } from "@/hooks/use-directory";
import {
  latestLocationsQueryOptions,
  pagedMapLeadsOptions,
  territoriesQueryOptions,
  useLead,
  type LeadFilters,
} from "@/hooks/use-leads";
import type { CrmMapHandle, MapLayers, MapMode } from "@/components/map/types";
import { SecuredProjectsSummary } from "@/components/crm/secured-projects-summary";
import { LockedInIndicator } from "@/components/crm/lead-lock-in";
import { LeadHeading } from "@/components/crm/lead-heading";
import { LeadDetail } from "@/components/crm/lead-detail";
import { LeadFormDialog } from "@/components/crm/lead-form";
import { LeadFilterFields, countActiveFilters } from "@/components/crm/lead-filters";
import { ErrorState, Loading, StatusBadge, TimeAgo, KV } from "@/components/crm/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { initials, LEAD_STATUSES, leadCode } from "@/lib/crm";
import { cn } from "@/lib/utils";

const CrmMap = lazy(() => import("@/components/map/crm-map"));
const EMPTY_LOCATIONS: ReadonlyArray<{ recorded_at: string }> = [];

export const Route = createFileRoute("/_authenticated/_app/map")({
  validateSearch: z.object({ lead: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Map · SIMEX CRM" },
      { name: "description", content: "Live map of leads, territories and field teams." },
      { property: "og:title", content: "Map · SIMEX CRM" },
      { property: "og:description", content: "Live map of leads, territories and field teams." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MapPage,
});

const TILE_STYLES = [
  { id: "org", label: "Standard" },
  {
    id: "hot",
    label: "Humanitarian",
    url: "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors, tiles by HOT",
  },
] as const;

type Panel =
  | { kind: "lead"; id: string }
  | { kind: "employee"; id: string }
  | { kind: "territory"; id: string }
  | null;

function MapPage() {
  const me = useMe();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const isMobile = useIsMobile(1024);
  const sheetDetails = useIsMobile(1280);
  const mapRef = useRef<CrmMapHandle>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { data: org } = useOrgSettings();
  const { data: people = [] } = usePeople();
  const [filters, setFilters] = useState<LeadFilters>({});
  const deferred = useDeferredValue(filters);
  const [layers, setLayers] = useState<MapLayers>(DEFAULT_MAP_LAYERS);
  const [priorities, setPriorities] = useState(DEFAULT_PRIORITY_FILTERS);
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
  const [iconsExpanded, setIconsExpanded] = useState(false);
  const [openCategory, setOpenCategory] = useState<MapCategory | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<{ kind: MapCategory; id: string } | null>(
    null,
  );
  // Presentation only: hiding a territory here never changes its stored data.
  const [hiddenTerritories, setHiddenTerritories] = useState<ReadonlySet<string>>(new Set());
  const [panel, setPanel] = useState<Panel>(search.lead ? { kind: "lead", id: search.lead } : null);
  const [mode, setMode] = useState<MapMode>("browse");
  const [addOpen, setAddOpen] = useState(false);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [sideOpen, setSideOpen] = useState(true);
  const [mobileSideOpen, setMobileSideOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [cssFull, setCssFull] = useState(false);
  const [tab, setTab] = useState("results");
  const [style, setStyle] = useState<(typeof TILE_STYLES)[number]["id"]>("org");

  const leadsQ = useInfiniteQuery(pagedMapLeadsOptions(deferred));
  const mapLeadRows = useMemo(
    () => leadsQ.data?.pages.flatMap((page) => page.rows) ?? [],
    [leadsQ.data],
  );
  const terrQ = useQuery(territoriesQueryOptions);
  const locQ = useQuery({
    ...latestLocationsQueryOptions,
    enabled: layers.employees || !!layers.managers,
  });
  const actQ = useQuery({
    queryKey: ["map-activities"],
    enabled: layers.activities,
    queryFn: async () => {
      const since = new Date(Date.now() - 30 * 86400_000).toISOString();
      const { data, error } = await supabase
        .from("lead_activities")
        .select("id, lead_id, type, description, occurred_at, metadata")
        .in("type", ["visit", "check_in"])
        .gte("occurred_at", since)
        .order("occurred_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data ?? [];
    },
  });

  const taskQ = useQuery({
    queryKey: ["map-tasks"],
    enabled: !!layers.tasks || !!layers.siteVisits,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tasks")
        .select("*, lead:leads!tasks_lead_id_fkey(id,name,latitude,longitude)")
        .in("status", ["pending", "in_progress"])
        .order("due_at", { nullsFirst: false })
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
  });
  const taskMarkers = useMemo(
    () =>
      (taskQ.data ?? [])
        .filter((t) => isTaskLayerVisible(t.kind, layers))
        .flatMap((t) => {
          const lead = t.lead;
          if (lead?.latitude == null || lead.longitude == null) return [];
          return [
            {
              id: t.id,
              lat: lead.latitude,
              lng: lead.longitude,
              leadId: lead.id,
              label: `${t.kind === "site_visit" ? "Site visit" : "Task"}: ${t.title}${t.due_at ? ` · ${new Date(t.due_at).toLocaleString()}` : ""}`,
              kind: t.kind === "site_visit" ? ("site_visit" as const) : ("task" as const),
            },
          ];
        }),
    [taskQ.data, layers],
  );
  useEffect(() => {
    if (search.lead) setPanel({ kind: "lead", id: search.lead });
  }, [search.lead]);

  useEffect(() => {
    const onFs = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const leads = useMemo(
    () => mapLeadRows.filter((l) => matchesMapPriority(l.priority, priorities)),
    [mapLeadRows, priorities],
  );
  const selectedLead = useLead(panel?.kind === "lead" ? panel.id : null).data?.lead;
  const mapped = useMemo(() => {
    const rows = leads.filter((lead) => lead.latitude != null && lead.longitude != null);
    if (
      selectedLead?.latitude != null &&
      selectedLead.longitude != null &&
      !rows.some((lead) => lead.id === selectedLead.id)
    )
      rows.push(selectedLead);
    return rows;
  }, [leads, selectedLead]);

  const unmapped = useMemo(() => leads.filter((l) => l.latitude == null), [leads]);
  const mapLeads = useMemo(
    () =>
      mapped.flatMap((l) =>
        l.latitude != null && l.longitude != null
          ? [
              {
                id: l.id,
                name: l.name,
                lat: l.latitude,
                lng: l.longitude,
                status: l.status,
                priority: l.priority,
                lockedIn: l.locked_in_value != null,
              },
            ]
          : [],
      ),
    [mapped],
  );
  const territories = useMemo(
    () =>
      (terrQ.data ?? [])
        .filter((t) => !hiddenTerritories.has(t.id))
        .map((t) => ({
          id: t.id,
          name: t.name,
          color: t.color,
          geojson: t.boundary_geojson,
          status: t.status,
        })),
    [terrQ.data, hiddenTerritories],
  );
  const staleMin = org?.settings?.location_stale_minutes ?? 15;
  const locationNow = useLocationClock(locQ.data ?? EMPTY_LOCATIONS);
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const employees = useMemo(
    () =>
      (locQ.data ?? [])
        .filter(
          (l) =>
            (l.is_sharing || l.user_id === me.id) &&
            locationNow > 0 &&
            isMemberLocationVisible(l.recorded_at, locationNow),
        )
        .map((l) => {
          const p = peopleById.get(l.user_id);
          return {
            role: p?.role ?? "employee",
            id: l.user_id,
            name: personName(p),
            initials: initials(p?.full_name),
            lat: l.latitude,
            lng: l.longitude,
            stale: locationNow - new Date(l.recorded_at).getTime() > staleMin * 60_000,
            accuracy: l.accuracy_m,
            recordedAt: l.recorded_at,
            zone: memberZone(
              l.user_id,
              p?.primary_team_id ? [p.primary_team_id] : [],
              l.latitude,
              l.longitude,
              (terrQ.data ?? []).map((t) => ({
                geojson: t.boundary_geojson,
                status: t.status,
                assigned_to: t.assigned_to,
                team_id: t.team_id,
              })),
            ),
          };
        }),
    [locQ.data, peopleById, staleMin, me.id, terrQ.data, locationNow],
  );
  const visibleEmployees = employees.filter((e) => isMemberLayerVisible(e.role, layers));
  const teamsById = useTeamsMap();

  // Records behind each toolbar category, built only from data this user can already read.
  const memberRows = useMemo((): MemberRow[] => {
    if (openCategory !== "employees" && openCategory !== "managers") return [];
    const wantManagers = openCategory === "managers";
    const located = new Map(employees.map((e) => [e.id, e]));
    const inScope = (p: (typeof people)[number]) =>
      located.has(p.id) ||
      p.id === me.id ||
      me.isAdmin ||
      (me.isManager && !!p.primary_team_id && me.managedTeamIds.includes(p.primary_team_id));
    return people
      .filter(
        (p) =>
          p.status === "active" &&
          (p.role === "manager") === wantManagers &&
          (wantManagers || p.role === "employee" || located.has(p.id)) &&
          inScope(p),
      )
      .map((p) => ({
        person: p,
        teamName: teamsById.get(p.primary_team_id ?? "")?.name ?? null,
        location: located.get(p.id) ?? null,
      }))
      .sort(
        (a, b) =>
          Number(!!b.location) - Number(!!a.location) ||
          personName(a.person).localeCompare(personName(b.person)),
      );
  }, [openCategory, employees, people, me, teamsById]);
  const taskRows = useMemo((): TaskRow[] => {
    if (openCategory !== "tasks" && openCategory !== "siteVisits") return [];
    return (taskQ.data ?? [])
      .filter((t) => (openCategory === "siteVisits") === (t.kind === "site_visit"))
      .map((t) => {
        const lead = t.lead;
        return {
          task: t,
          leadName: lead?.name ?? null,
          position:
            lead?.latitude != null && lead.longitude != null
              ? { lat: lead.latitude, lng: lead.longitude }
              : null,
          assignee: t.assigned_to ? (peopleById.get(t.assigned_to) ?? null) : null,
        };
      });
  }, [openCategory, taskQ.data, peopleById]);
  const territoryRows = useMemo((): TerritoryRow[] => {
    if (openCategory !== "territories") return [];
    const counts = new Map<string, number>();
    for (const l of mapLeadRows)
      if (l.territory_id) counts.set(l.territory_id, (counts.get(l.territory_id) ?? 0) + 1);
    return (terrQ.data ?? []).map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      status: t.status,
      teamName: teamsById.get(t.team_id ?? "")?.name ?? null,
      leadCount: counts.get(t.id) ?? 0,
      hidden: hiddenTerritories.has(t.id),
    }));
  }, [openCategory, terrQ.data, mapLeadRows, teamsById, hiddenTerritories]);

  function toggleToolbar(key: MapToolbarKey) {
    if (key === "high" || key === "medium") {
      setPriorities((p) => toggleMapPriority(key, p));
      setFilters((f) => ({ ...f, priorities: [] }));
      setOpenCategory(null);
      setSelectedRecord(null);
      setTab("results");
      setLayers((s) => ({ ...s, leads: true }));
      if (isMobile) setMobileSideOpen(true);
      else setSideOpen(true);
      return;
    }
    setMobileSideOpen(false);
    const next = toggleMapCategory(key, layers, openCategory);
    setLayers(next.layers);
    setOpenCategory(next.openCategory);
    if (next.openCategory !== openCategory) setSelectedRecord(null);
  }
  function selectRecord(id: string) {
    if (!openCategory) return;
    const already = selectedRecord?.kind === openCategory && selectedRecord.id === id;
    setSelectedRecord(already ? null : { kind: openCategory, id });
    if (already) return;
    if (openCategory === "employees" || openCategory === "managers") {
      const loc = employees.find((e) => e.id === id);
      if (loc) mapRef.current?.flyTo(loc.lat, loc.lng, 16);
    } else if (openCategory === "territories") {
      const t = terrQ.data?.find((x) => x.id === id);
      if (t) {
        if (hiddenTerritories.has(id)) toggleTerritory(id);
        mapRef.current?.fitGeojson(t.boundary_geojson);
      }
    } else {
      const row = taskRows.find((r) => r.task.id === id);
      if (row?.position) mapRef.current?.flyTo(row.position.lat, row.position.lng, 16);
    }
  }
  function toggleTerritory(id: string) {
    setHiddenTerritories((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  useEffect(() => {
    // Turning a layer off elsewhere (the Layers tab) also closes its record panel.
    if (openCategory && !layers[openCategory]) setOpenCategory(null);
  }, [layers, openCategory]);
  const selectedId = selectedRecord?.kind === openCategory ? selectedRecord.id : null;
  const activities = useMemo(
    () =>
      (actQ.data ?? []).flatMap((a) => {
        const pos = (a.metadata as { position?: { lat: number; lng: number } | null } | null)
          ?.position;
        return pos
          ? [{ id: a.id, lat: pos.lat, lng: pos.lng, label: a.description, leadId: a.lead_id }]
          : [];
      }),
    [actQ.data],
  );

  const tileStyle = TILE_STYLES.find((s) => s.id === style) ?? TILE_STYLES[0];
  const tileUrl =
    "url" in tileStyle
      ? tileStyle.url
      : (org?.settings?.map_tile_url ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
  const attribution =
    "attribution" in tileStyle
      ? tileStyle.attribution
      : (org?.settings?.map_tile_attribution ?? "&copy; OpenStreetMap contributors");
  const center: [number, number] = [
    org?.settings?.map_center_lat ?? 23.8103,
    org?.settings?.map_center_lng ?? 90.4125,
  ];

  function openLead(id: string) {
    setMobileSideOpen(false);
    setPanel({ kind: "lead", id });
    navigate({ search: { lead: id }, replace: true });
  }
  function closePanel() {
    setPanel(null);
    navigate({ search: {}, replace: true });
  }
  function refresh() {
    void qc.invalidateQueries({ queryKey: ["leads"] });
    void qc.invalidateQueries({ queryKey: ["secured-projects"] });
    void qc.invalidateQueries({ queryKey: ["territories"] });
    void qc.invalidateQueries({ queryKey: ["locations"] });
    void qc.invalidateQueries({ queryKey: ["map-activities"] });
    void qc.invalidateQueries({ queryKey: ["map-tasks"] });
    toast.success("Map refreshed");
  }
  function toggleFullscreen() {
    // Real fullscreen when the browser allows it; otherwise (e.g. inside a frame) fill the window.
    if (document.fullscreenElement) return void document.exitFullscreen();
    if (cssFull) return setCssFull(false);
    const el = wrapRef.current;
    if (el?.requestFullscreen && document.fullscreenEnabled)
      el.requestFullscreen().catch(() => setCssFull(true));
    else setCssFull(true);
  }

  const selectedPosition =
    panel?.kind === "lead" ? mapped.find((l) => l.id === panel.id) : undefined;
  useEffect(() => {
    // Newly saved leads may arrive after the details panel has already opened.
    if (selectedPosition?.latitude != null && selectedPosition.longitude != null) {
      mapRef.current?.flyTo(selectedPosition.latitude, selectedPosition.longitude);
    }
  }, [selectedPosition?.id, selectedPosition?.latitude, selectedPosition?.longitude]);

  const filterCount = countActiveFilters(filters);
  function changeLeadFilters(next: LeadFilters) {
    if (JSON.stringify(next.priorities ?? []) !== JSON.stringify(filters.priorities ?? [])) {
      setPriorities(DEFAULT_PRIORITY_FILTERS);
    }
    setFilters(next);
  }

  const side = (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b p-3">
        {isMobile && (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center">
            <h2 className="text-sm font-semibold">Leads & filters</h2>
            <Button
              size="icon"
              variant="ghost"
              onClick={() => setMobileSideOpen(false)}
              aria-label="Close leads and filters"
            >
              <X />
            </Button>
          </div>
        )}
        <div className="relative">
          <Search className="absolute left-3 top-3.5 size-4 text-muted-foreground" />
          <Input
            className="pl-8"
            value={filters.q ?? ""}
            onChange={(e) => setFilters({ ...filters, q: e.target.value })}
            placeholder="Search name, company, phone, address"
            aria-label="Search leads"
          />
        </div>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>
            {leadsQ.isFetching
              ? "Updating…"
              : `${mapped.length} on map · ${unmapped.length} unmapped`}
          </span>
          {filterCount > 0 && (
            <button
              className="font-medium text-primary hover:underline"
              onClick={() => setFilters({})}
            >
              Clear filters
            </button>
          )}
        </div>
      </div>
      <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList className="mx-3 mt-2 grid h-10 grid-cols-3 lg:h-9">
          <TabsTrigger value="results">Results</TabsTrigger>
          <TabsTrigger value="filters">
            Filters
            {filterCount > 0 && <Badge className="ml-1 h-4 px-1 text-[10px]">{filterCount}</Badge>}
          </TabsTrigger>
          <TabsTrigger value="layers">Layers</TabsTrigger>
        </TabsList>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <TabsContent value="results" className="mt-0 space-y-1.5 lg:space-y-1">
            {leadsQ.hasNextPage && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={leadsQ.isFetchingNextPage}
                onClick={() => void leadsQ.fetchNextPage()}
              >
                Load more leads
              </Button>
            )}
            {leadsQ.isLoading && <Loading />}
            {leadsQ.error && <ErrorState error={leadsQ.error} />}
            {leadsQ.isSuccess && leads.length === 0 && (
              <p className="p-4 text-center text-sm text-muted-foreground">No leads match.</p>
            )}
            {unmapped.length > 0 && (
              <p className="px-1 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-warning">
                Unmapped leads ({unmapped.length})
              </p>
            )}
            {[...unmapped, ...mapped].map((l, i) => (
              <div key={l.id}>
                {i === unmapped.length && unmapped.length > 0 && (
                  <p className="px-1 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    On map
                  </p>
                )}
                <button
                  onClick={() => openLead(l.id)}
                  className={cn(
                    "w-full rounded-lg border bg-card px-3 py-2.5 text-left lg:border-transparent lg:bg-transparent lg:px-2.5 lg:py-2 transition-colors hover:bg-accent",
                    panel?.kind === "lead" && panel.id === l.id && "border-primary/40 bg-accent",
                  )}
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <div>
                      <LeadHeading lead={l} />
                      <LockedInIndicator lead={l} />
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {leadCode(l.lead_number)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <StatusBadge status={l.status} className="py-0 text-[11px]" />
                    {!l.company_name?.trim() && l.address && (
                      <span className="min-w-0 truncate text-xs text-muted-foreground">
                        {l.address}
                      </span>
                    )}
                  </div>
                </button>
              </div>
            ))}
          </TabsContent>
          <TabsContent value="filters" className="mt-0">
            <LeadFilterFields
              value={filters}
              onChange={changeLeadFilters}
              territories={terrQ.data ?? []}
              showSearch={false}
            />
          </TabsContent>
          <TabsContent value="layers" className="mt-0 space-y-3">
            {(
              [
                ["leads", "Leads", `${mapped.length} mapped`],
                ["territories", "Territories", `${territories.length} areas`],
                ["managers", "Managers", "Within your scope"],
                ["siteVisits", "Site visits", "Scheduled, located leads"],
                ["tasks", "Tasks", "Located leads"],
                [
                  "employees",
                  "Employee locations",
                  me.isAdmin || me.isManager ? "Within your scope" : "Your own location",
                ],
                ["activities", "Visits & check-ins", "Last 30 days"],
              ] as const
            ).map(([k, label, hint]) => (
              <label key={k} className="flex items-center justify-between rounded-lg border p-3">
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
                <Switch
                  checked={!!layers[k]}
                  onCheckedChange={(c) => setLayers((s) => ({ ...s, [k]: c }))}
                  aria-label={`Show ${label}`}
                />
              </label>
            ))}
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Map style</p>
              <div className="grid grid-cols-2 gap-2">
                {TILE_STYLES.map((s) => (
                  <Button
                    key={s.id}
                    size="sm"
                    variant={style === s.id ? "default" : "outline"}
                    onClick={() => setStyle(s.id)}
                  >
                    {s.label}
                  </Button>
                ))}
              </div>
            </div>
            <div className="space-y-2 border-t pt-3">
              <p className="text-sm font-medium">Marker legend</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <span className="flex gap-2">
                  <MapPin className="size-4" />
                  Leads
                </span>
                <span className="flex gap-2">
                  <Crown className="size-4" />
                  Managers
                </span>
                <span className="flex gap-2">
                  <UserRound className="size-4" />
                  Employees
                </span>
                <span className="flex gap-2">
                  <CalendarCheck className="size-4" />
                  Tasks / visits
                </span>
                <span className="flex gap-2">
                  <Hexagon className="size-4" />
                  Territories
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                <span className="text-success">Inside</span> ·{" "}
                <span className="text-destructive">Outside</span> ·{" "}
                <span className="text-info">Unassigned territory</span>
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="mb-2 text-sm font-medium">Status legend</p>
              <div className="grid grid-cols-1 gap-1">
                {LEAD_STATUSES.map((s) => (
                  <span key={s.value} className="flex items-center gap-2 text-xs">
                    <span className="size-2.5 rounded-full" style={{ background: s.color }} />
                    {s.label}
                  </span>
                ))}
              </div>
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );

  const panelContent =
    panel &&
    (panel.kind === "lead" ? (
      <LeadDetail
        key={panel.id}
        leadId={panel.id}
        compact
        onClose={closePanel}
        onShowOnMap={(l) => {
          if (l.latitude != null && l.longitude != null)
            mapRef.current?.flyTo(l.latitude, l.longitude);
        }}
      />
    ) : panel.kind === "employee" ? (
      <EmployeePanel
        id={panel.id}
        onClose={closePanel}
        loc={employees.find((e) => e.id === panel.id)}
      />
    ) : (
      <TerritoryPanel
        id={panel.id}
        onClose={closePanel}
        leadsInside={leads.filter((l) => l.territory_id === panel.id).length}
        onFilter={() => setFilters({ ...filters, territoryId: panel.id })}
      />
    ));

  const ctrl = (icon: React.ReactNode, label: string, onClick: () => void, active?: boolean) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          className={cn(MAP_CONTROL, active && MAP_CONTROL_ACTIVE)}
          onClick={onClick}
          aria-label={label}
          aria-pressed={!!active}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div
      ref={wrapRef}
      className={cn("isolate flex h-full min-h-0 bg-background", cssFull && "fixed inset-0 z-40")}
    >
      {!isMobile && sideOpen && (
        <aside className="w-64 shrink-0 border-r bg-card xl:w-80">{side}</aside>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <ClientOnly fallback={<Loading label="Loading map…" className="h-full" />}>
            <Suspense fallback={<Loading label="Loading map…" className="h-full" />}>
              <CrmMap
                ref={mapRef}
                tileUrl={tileUrl}
                attribution={attribution}
                center={center}
                zoom={org?.settings?.map_default_zoom ?? 11}
                leads={mapLeads}
                selectedLeadId={panel?.kind === "lead" ? panel.id : null}
                territories={territories}
                highlightedTerritoryId={
                  panel?.kind === "territory"
                    ? panel.id
                    : selectedRecord?.kind === "territories"
                      ? selectedRecord.id
                      : null
                }
                selectedEmployeeId={
                  selectedRecord?.kind === "employees" || selectedRecord?.kind === "managers"
                    ? selectedRecord.id
                    : panel?.kind === "employee"
                      ? panel.id
                      : null
                }
                selectedTaskId={
                  selectedRecord?.kind === "tasks" || selectedRecord?.kind === "siteVisits"
                    ? selectedRecord.id
                    : null
                }
                employees={visibleEmployees}
                tasks={taskMarkers}
                activities={activities}
                layers={layers}
                mode={mode}
                onLeadClick={openLead}
                onTerritoryClick={(id) => setPanel({ kind: "territory", id })}
                onEmployeeClick={(id) => setPanel({ kind: "employee", id })}
                onTaskClick={setSelectedTask}
                onPick={(lat, lng) => {
                  setCoords({ lat, lng });
                  setMode("browse");
                  setAddOpen(true);
                }}
                onLocateError={(m) => toast.error(m)}
              />
            </Suspense>
          </ClientOnly>

          <div className="pointer-events-none absolute left-3 right-[6.5rem] top-3 z-20 sm:right-16">
            <div className="flex flex-wrap items-start gap-1.5">
              <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
                {isMobile ? (
                  <Button
                    variant="secondary"
                    className={cn(MAP_CONTROL, "w-auto px-3")}
                    onClick={() => {
                      setTab("results");
                      setMobileSideOpen(true);
                    }}
                  >
                    <Filter /> Leads
                  </Button>
                ) : (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="secondary"
                        className={MAP_CONTROL}
                        onClick={() => setSideOpen((s) => !s)}
                        aria-label={sideOpen ? "Hide side panel" : "Show side panel"}
                      >
                        {sideOpen ? <PanelLeftClose /> : <PanelLeftOpen />}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {sideOpen ? "Hide side panel" : "Show side panel"}
                    </TooltipContent>
                  </Tooltip>
                )}
                <Button
                  className="h-10 shrink-0 rounded-lg px-3 shadow-sm [&_svg]:size-[18px]"
                  onClick={() => {
                    setCoords(null);
                    setAddOpen(true);
                  }}
                  aria-label="Add lead"
                >
                  <Plus />
                  <span className="hidden sm:inline">Add lead</span>
                </Button>
              </div>
              <div className="pointer-events-auto contents [&>*]:pointer-events-auto">
                <MapIconToolbar
                  expanded={iconsExpanded}
                  onExpandedChange={setIconsExpanded}
                  layers={layers}
                  priorities={priorities}
                  openCategory={openCategory}
                  priorityPanelOpen={
                    !openCategory && tab === "results" && (isMobile ? mobileSideOpen : sideOpen)
                  }
                  onToggle={toggleToolbar}
                />
              </div>
            </div>
            {(priorities.high || priorities.medium) && (
              <div className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Active priority filters">
                {(["high", "medium"] as const)
                  .filter((k) => priorities[k])
                  .map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setPriorities((p) => ({ ...p, [k]: false }))}
                      className="pointer-events-auto inline-flex h-7 items-center gap-1.5 rounded-full border bg-card px-2.5 text-xs font-medium shadow-sm hover:bg-accent"
                      aria-label={`Remove ${k === "high" ? "High" : "Medium"} priority filter`}
                    >
                      <span
                        className={cn(
                          "size-2 rounded-full",
                          k === "high" ? "bg-destructive" : "bg-warning",
                        )}
                      />
                      {k === "high" ? "High priority" : "Medium priority"}
                      <X className="size-3" />
                    </button>
                  ))}
              </div>
            )}
          </div>
          {openCategory && (
            <MapCategoryPanel
              key={openCategory}
              category={openCategory}
              mobile={isMobile}
              lowered={priorities.high || priorities.medium}
              members={memberRows}
              tasks={taskRows}
              territories={territoryRows}
              selectedId={selectedId}
              canOpenProfiles={me.isAdmin || me.isManager}
              onSelect={selectRecord}
              onClose={() => setOpenCategory(null)}
              onOpenLead={openLead}
              onOpenTask={setSelectedTask}
              onOpenTerritory={(id) => setPanel({ kind: "territory", id })}
              onToggleTerritory={toggleTerritory}
            />
          )}

          <div className="pointer-events-none absolute right-3 top-3 z-20">
            <div className="pointer-events-auto grid shrink-0 grid-cols-2 gap-1.5 sm:grid-cols-1">
              {!isMobile && ctrl(<Plus />, "Zoom in", () => mapRef.current?.zoomIn())}
              {!isMobile && ctrl(<Minus />, "Zoom out", () => mapRef.current?.zoomOut())}
              {ctrl(
                fullscreen || cssFull ? <Shrink /> : <Expand />,
                fullscreen || cssFull ? "Exit fullscreen" : "Fullscreen",
                toggleFullscreen,
              )}
              {ctrl(<Locate />, "My location", () => mapRef.current?.locate())}
              {ctrl(<ScanSearch />, "Fit all leads", () =>
                mapLeads.length
                  ? mapRef.current?.fitLeads()
                  : toast.info("No leads with a map position to fit"),
              )}
              {ctrl(
                <RefreshCw className={leadsQ.isFetching ? "animate-spin" : ""} />,
                "Refresh map",
                refresh,
              )}
              {ctrl(
                <MapPinPlus />,
                mode === "pick" ? "Cancel picking" : "Add lead at a map point",
                () => setMode((m) => (m === "pick" ? "browse" : "pick")),
                mode === "pick",
              )}
              {ctrl(<Layers />, "Map layers / filters", () => {
                setTab("layers");
                if (isMobile) setMobileSideOpen(true);
                else setSideOpen(true);
              })}
            </div>
          </div>
          {mode === "browse" && (
            <div className="pointer-events-none absolute inset-x-3 bottom-8 z-20 flex md:justify-end">
              <div className="pointer-events-auto min-w-0 max-w-full">
                <SecuredProjectsSummary
                  onLocate={(id, latitude, longitude) => {
                    setLayers((previous) => ({ ...previous, leads: true }));
                    openLead(id);
                    mapRef.current?.flyTo(latitude, longitude, 16);
                  }}
                />
              </div>
            </div>
          )}
          {mode === "pick" && (
            <div className="absolute bottom-8 left-3 right-3 z-20 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border bg-card px-4 py-2 text-sm shadow-panel">
              <Crosshair className="size-4 shrink-0 text-primary" />
              <span className="min-w-0 text-xs sm:text-sm">Select a lead location</span>
              <Button
                size="icon"
                variant="ghost"
                className="size-7"
                onClick={() => setMode("browse")}
                aria-label="Cancel"
              >
                <X />
              </Button>
            </div>
          )}
        </div>
      </div>

      {!sheetDetails && panel && (
        <aside className="w-[420px] shrink-0 border-l bg-card">{panelContent}</aside>
      )}
      {sheetDetails && (
        <>
          <Sheet open={!!panel} onOpenChange={(o) => !o && closePanel()}>
            <SheetContent
              side="bottom"
              className="h-[92dvh] overflow-hidden p-0 sm:ml-auto sm:h-dvh sm:w-[520px] sm:max-w-full [&>button]:hidden"
            >
              <SheetTitle className="sr-only">Details</SheetTitle>
              {panelContent}
            </SheetContent>
          </Sheet>
          <Sheet open={mobileSideOpen} onOpenChange={setMobileSideOpen}>
            <SheetContent side="left" className="w-[88vw] overflow-hidden p-0 [&>button]:hidden">
              <SheetTitle className="sr-only">Leads and filters</SheetTitle>
              {side}
            </SheetContent>
          </Sheet>
        </>
      )}

      <LeadFormDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        initialCoords={coords}
        onSaved={(id, position) => {
          if (position) mapRef.current?.flyTo(position.lat, position.lng);
          openLead(id);
        }}
      />
      <TaskDialog
        open={!!selectedTask}
        task={(taskQ.data ?? []).find((t) => t.id === selectedTask) ?? null}
        onOpenChange={(open) => {
          if (!open) setSelectedTask(null);
        }}
      />
    </div>
  );
}

function EmployeePanel({
  id,
  onClose,
  loc,
}: {
  id: string;
  onClose: () => void;
  loc:
    | { recordedAt: string; stale: boolean; lat: number; lng: number; accuracy: number | null }
    | undefined;
}) {
  const { data: people = [] } = usePeople();
  const teams = useTeamsMap();
  const p = people.find((x) => x.id === id);
  return (
    <div className="p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Employee</p>
          <h2 className="text-lg font-semibold">{personName(p)}</h2>
          <p className="text-sm capitalize text-muted-foreground">
            {p?.role} · {teams.get(p?.primary_team_id ?? "")?.name ?? "No team"}
          </p>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel">
          <X />
        </Button>
      </div>
      {loc && (
        <dl className="mt-4">
          <KV label="Last update">
            <TimeAgo date={loc.recordedAt} />{" "}
            {loc.stale && (
              <Badge variant="outline" className="ml-1">
                Stale
              </Badge>
            )}
          </KV>
          <KV label="Position">
            <span className="font-mono text-xs">
              {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)}
            </span>
          </KV>
          <KV label="Accuracy">{loc.accuracy ? `±${Math.round(loc.accuracy)} m` : "—"}</KV>
        </dl>
      )}
      <Button asChild variant="outline" className="mt-4 w-full">
        <Link to="/employees/$userId" params={{ userId: id }}>
          Open employee profile
        </Link>
      </Button>
    </div>
  );
}

function TerritoryPanel({
  id,
  onClose,
  leadsInside,
  onFilter,
}: {
  id: string;
  onClose: () => void;
  leadsInside: number;
  onFilter: () => void;
}) {
  const { data: terrs = [] } = useQuery(territoriesQueryOptions);
  const { data: people = [] } = usePeople();
  const teams = useTeamsMap();
  const t = terrs.find((x) => x.id === id);
  if (!t) return null;
  return (
    <div className="p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Territory</p>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <span className="size-3 rounded-sm" style={{ background: t.color }} />
            {t.name}
          </h2>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel">
          <X />
        </Button>
      </div>
      {t.description && <p className="mt-2 text-sm text-muted-foreground">{t.description}</p>}
      <dl className="mt-4">
        <KV label="Team">{teams.get(t.team_id ?? "")?.name ?? "—"}</KV>
        <KV label="Assigned to">
          {t.assigned_to ? personName(people.find((p) => p.id === t.assigned_to)) : "—"}
        </KV>
        <KV label="Area">{t.area_sq_km != null ? `${t.area_sq_km.toFixed(2)} km²` : "—"}</KV>
        <KV label="Status">
          <span className="capitalize">{t.status}</span>
        </KV>
        <KV label="Leads inside">{leadsInside} visible to you</KV>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        Territory ownership doesn't change who owns the leads inside it.
      </p>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onFilter}>
          Show its leads
        </Button>
        <Button asChild variant="outline" className="flex-1">
          <Link to="/territories" search={{ id }}>
            Manage
          </Link>
        </Button>
      </div>
    </div>
  );
}
