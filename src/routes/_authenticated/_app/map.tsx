import { useCustomerLogos } from "@/lib/customer-logos";
import {
  DEFAULT_MAP_LAYERS,
  isMemberLayerVisible,
  isTaskLayerVisible,
  toggleMapCategory,
  type MapCategory,
} from "@/lib/map-layer-rules";
import { MapButton, MapIconRail, MapMenu } from "@/components/crm/map-floating-controls";
import { PersonAvatar } from "@/components/crm/person-avatar";
import { BusinessRanges, BusinessSwitches } from "@/components/crm/map-business-filters";
import { CompanyCategoryManager } from "@/components/crm/company-category-manager";
import { useCompanyCategories } from "@/hooks/use-company-categories";
import { categoryIcon, categoryKey, UNCATEGORIZED } from "@/lib/company-categories";
import {
  activeLock,
  hasMapPosition,
  mapLeadPredicate,
  toggleChoice,
  type MapLeadFilters,
} from "@/lib/map-lead-filters";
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
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { toast } from "sonner";
import {
  Crosshair,
  Expand,
  SlidersHorizontal,
  LockKeyhole,
  ListFilter,
  List,
  Settings2,
  UserCheck,
  Layers,
  Locate,
  Minus,
  Plus,
  RefreshCw,
  Shrink,
  MapPinPlus,
  PanelRightClose,
  PanelRightOpen,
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
import {
  useOrgSettings,
  usePeople,
  useTeams,
  useTeamsMap,
  personName,
  type Person,
} from "@/hooks/use-directory";
import {
  latestLocationsQueryOptions,
  allMapLeadsOptions,
  territoriesQueryOptions,
} from "@/hooks/use-leads";
import type { CrmMapHandle, MapLayers, MapMode } from "@/components/map/types";
import { CompanySalesSummary } from "@/components/crm/company-sales-summary";
import { TravelHistory, type MapTravel } from "@/components/crm/travel-history";
import { crmRpc, crmTable, inTrackingHours, type CustomerLocation } from "@/lib/customer-workflows";
import { useTrackingSettings } from "@/hooks/use-location-sharing";
import { LockedInIndicator } from "@/components/crm/lead-lock-in";
import { LeadHeading } from "@/components/crm/lead-heading";
import { LeadDetail } from "@/components/crm/lead-detail";
import { LeadFormDialog } from "@/components/crm/lead-form";
import { LeadFilterFields, MultiPick, countActiveFilters } from "@/components/crm/lead-filters";
import { ErrorState, Loading, StatusBadge, TimeAgo, KV } from "@/components/crm/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useIsMobile } from "@/hooks/use-mobile";
import { initials, LEAD_STATUSES, leadCode } from "@/lib/crm";
import { cn } from "@/lib/utils";

const CrmMap = lazy(() => import("@/components/map/crm-map"));
const AVATAR_COLORS = ["bg-indigo-700", "bg-teal-700", "bg-blue-700", "bg-violet-700"];
const EMPTY_PEOPLE: Person[] = [];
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
  const { data: org } = useOrgSettings();
  const peopleQ = usePeople();
  const teamsQ = useTeams();
  const people = peopleQ.data ?? EMPTY_PEOPLE;
  const teamsById = useMemo(
    () => new Map(teamsQ.data?.map((team) => [team.id, team])),
    [teamsQ.data],
  );
  const [filters, setFilters] = useState<MapLeadFilters>({});
  const categoriesQ = useCompanyCategories();
  const deferred = useDeferredValue(filters);
  const [layers, setLayers] = useState<MapLayers>(DEFAULT_MAP_LAYERS);
  const [selectedTask, setSelectedTask] = useState<string | null>(null);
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
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const mapControlId = useId();
  const categoryControlId = `${mapControlId}-categories`;
  const directoryControlId = `${mapControlId}-directory`;
  const businessControlId = `${mapControlId}-business`;
  const [resultLimit, setResultLimit] = useState(80);
  const [cssFull, setCssFull] = useState(false);
  const [tab, setTab] = useState("results");
  const [style, setStyle] = useState<(typeof TILE_STYLES)[number]["id"]>("org");

  const leadsQ = useQuery(allMapLeadsOptions);
  const mapLeadRows = leadsQ.data;
  const terrQ = useQuery(territoriesQueryOptions);
  const locQ = useQuery({
    ...latestLocationsQueryOptions,
    enabled: layers.employees || !!layers.managers,
  });
  const { data: trackingSchedule } = useTrackingSettings();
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
    enabled: !!layers.tasks || !!layers.siteVisits || !!filters.followUps?.length,
    queryFn: async ({ signal }) => {
      const size = 500;
      const base = () =>
        supabase
          .from("tasks")
          .select("*, lead:leads!tasks_lead_id_fkey(id,name,latitude,longitude)")
          .in("status", ["pending", "in_progress"]);
      let cursor: string | undefined;
      const rows: NonNullable<Awaited<ReturnType<typeof base>>["data"]> = [];
      for (;;) {
        let query = base();
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query.order("id").limit(size).abortSignal(signal);
        if (error) throw error;
        rows.push(...data);
        if (data.length < size) break;
        cursor = data.at(-1)!.id;
      }
      return rows.sort((left, right) => (left.due_at ?? "z").localeCompare(right.due_at ?? "z"));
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
    if (!cssFull) return;
    function exit(event: KeyboardEvent) {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector('[role="dialog"]')
      ) {
        setCssFull(false);
      }
    }
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [cssFull]);

  const currentTime = useLocationClock(EMPTY_LOCATIONS);
  const filterTime = deferred.recent || deferred.followUps?.length ? currentTime : 0;
  const followUpTasks = useMemo(() => {
    const dates = new Map<string, string[]>();
    for (const task of taskQ.data ?? []) {
      if (task.kind === "site_visit" || !task.lead_id || !task.due_at) continue;
      const list = dates.get(task.lead_id) ?? [];
      list.push(task.due_at);
      dates.set(task.lead_id, list);
    }
    return dates;
  }, [taskQ.data]);

  const locationsQ = useQuery({
    queryKey: ["crm-map-customer-locations"],
    queryFn: async ({ signal }) => {
      const rows: CustomerLocation[] = [];
      for (let offset = 0; ; offset += 400) {
        const { data, error } = await crmTable("crm_customer_locations")
          .select("id,lead_id,name,latitude,longitude")
          .eq("active", true)
          .eq("is_primary", false)
          .not("latitude", "is", null)
          .order("id")
          .range(offset, offset + 399)
          .abortSignal(signal);
        if (error) throw error;
        rows.push(...((data ?? []) as CustomerLocation[]));
        if ((data ?? []).length < 400) return rows;
      }
    },
  });
  const additionalLocations = useMemo(
    () => new Map((locationsQ.data ?? []).map((location) => [location.lead_id, true])),
    [locationsQ.data],
  );
  const availableCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lead of mapLeadRows ?? []) {
      if (!hasMapPosition(lead) && !additionalLocations.has(lead.id)) continue;
      const id = categoryKey(lead.company_category_id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [mapLeadRows, additionalLocations]);

  // Drop selections that no longer have any accessible, mappable leads.
  useEffect(() => {
    if (!leadsQ.isSuccess || !locationsQ.isFetched) return;
    setFilters((previous) => {
      if (!previous.categories?.length) return previous;
      const categories = previous.categories.filter((id) => availableCounts.has(id));
      return categories.length === previous.categories.length
        ? previous
        : { ...previous, categories };
    });
  }, [availableCounts, leadsQ.isSuccess, locationsQ.isFetched]);

  const leads = useMemo(() => {
    const match = mapLeadPredicate(deferred, filterTime, followUpTasks);
    return (mapLeadRows ?? []).filter(match);
  }, [mapLeadRows, deferred, filterTime, followUpTasks]);
  const categoryMetadata = useMemo(
    () => new Map(categoriesQ.data?.map((item) => [item.id, item])),
    [categoriesQ.data],
  );
  const optionCounts = useMemo(() => {
    const categories = new Map<string, number>();
    const owners = new Map<string, number>();
    const teams = new Map<string, number>();
    const matchesCategory = mapLeadPredicate(deferred, filterTime, followUpTasks, "categories");
    const matchesOwner = mapLeadPredicate(deferred, filterTime, followUpTasks, "ownerIds");
    const matchesTeam = mapLeadPredicate(deferred, filterTime, followUpTasks, "teamIds");
    for (const lead of mapLeadRows ?? []) {
      if (!hasMapPosition(lead) && !additionalLocations.has(lead.id)) continue;
      if (matchesCategory(lead)) {
        const id = categoryKey(lead.company_category_id);
        categories.set(id, (categories.get(id) ?? 0) + 1);
      }
      if (lead.owner_id && matchesOwner(lead)) {
        owners.set(lead.owner_id, (owners.get(lead.owner_id) ?? 0) + 1);
      }
      if (lead.team_id && matchesTeam(lead)) {
        teams.set(lead.team_id, (teams.get(lead.team_id) ?? 0) + 1);
      }
    }
    return { categories, owners, teams };
  }, [mapLeadRows, deferred, filterTime, followUpTasks, additionalLocations]);
  const categoryOptions = useMemo(() => {
    const list = (categoriesQ.data ?? [])
      .filter((item) => availableCounts.has(item.id))
      .map(({ id, name, icon }) => ({
        id,
        name,
        icon,
        count: optionCounts.categories.get(id) ?? 0,
      }));
    return availableCounts.has(UNCATEGORIZED)
      ? [
          ...list,
          {
            id: UNCATEGORIZED,
            name: "Uncategorized",
            icon: undefined,
            count: optionCounts.categories.get(UNCATEGORIZED) ?? 0,
          },
        ]
      : list;
  }, [categoriesQ.data, optionCounts.categories, availableCounts]);
  const [travel, setTravel] = useState<MapTravel | null>(null);
  const [travelOwner, setTravelOwner] = useState<string | null>(null);
  const onShowRoute = useCallback((route: MapTravel | null, employeeId: string) => {
    setTravel(route);
    setTravelOwner(route ? employeeId : null);
  }, []);
  const travelProfile = people.find((person) => person.id === travelOwner);
  const visibleTravel =
    travel &&
    (travelOwner === me.id ||
      (travelProfile?.status === "active" && travelProfile.location_sharing))
      ? travel
      : null;
  const mapped = useMemo(
    () => leads.filter((lead) => hasMapPosition(lead) || additionalLocations.has(lead.id)),
    [leads, additionalLocations],
  );
  const unmapped = useMemo(
    () => leads.filter((lead) => !hasMapPosition(lead) && !additionalLocations.has(lead.id)),
    [leads, additionalLocations],
  );
  const logos = useCustomerLogos(
    [...unmapped, ...mapped].slice(0, resultLimit).map((lead) => lead.id),
  );
  const mapLeads = useMemo(() => {
    const base = (lead: (typeof leads)[number]) => ({
      name: lead.company_name?.trim() || lead.name,
      status: lead.status,
      priority: lead.priority,
      lockedIn: activeLock(lead),
      category: lead.company_category_id
        ? categoryMetadata.get(lead.company_category_id)?.name
        : "Uncategorized",
    });
    const byId = new Map(mapped.map((lead) => [lead.id, lead]));
    return [
      ...mapped
        .filter(hasMapPosition)
        .map((lead) => ({ ...base(lead), id: lead.id, lat: lead.latitude!, lng: lead.longitude! })),
      ...(locationsQ.data ?? []).flatMap((location) => {
        const lead = byId.get(location.lead_id);
        if (!lead || location.latitude === null || location.longitude === null) return [];
        return [
          {
            ...base(lead),
            id: location.id,
            customerId: lead.id,
            name: `${base(lead).name} · ${location.name}`,
            lat: location.latitude,
            lng: location.longitude,
          },
        ];
      }),
    ];
  }, [mapped, categoryMetadata, locationsQ.data]);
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
  const livePositions = useMemo(
    () =>
      !trackingSchedule || !locationNow || !inTrackingHours(trackingSchedule, new Date(locationNow))
        ? []
        : (locQ.data ?? []).filter((location) => {
            const person = peopleById.get(location.user_id);
            return (
              location.is_sharing &&
              person?.status === "active" &&
              person.location_sharing &&
              isMemberLocationVisible(location.recorded_at, locationNow)
            );
          }),
    [locQ.data, locationNow, peopleById, trackingSchedule],
  );
  const avatarPaths = [
    ...new Set(
      livePositions
        .map((location) => peopleById.get(location.user_id)?.avatar_path)
        .filter((path): path is string => !!path),
    ),
  ];
  const markerAvatars = useQueries({
    queries: avatarPaths.map((path) => ({
      queryKey: ["map-employee-avatar", path],
      staleTime: 10 * 60_000,
      queryFn: async () => {
        const { data, error } = await supabase.storage.from("profile-pictures").download(path);
        if (error) throw error;
        return new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(data);
        });
      },
    })),
    combine: (results) =>
      Object.fromEntries(avatarPaths.map((path, index) => [path, results[index]?.data])),
  });
  const employees = useMemo(
    () =>
      livePositions.map((l) => {
        const p = peopleById.get(l.user_id);
        return {
          role: p?.role ?? "employee",
          id: l.user_id,
          name: personName(p),
          initials: initials(p?.full_name),
          avatarUrl: markerAvatars[p?.avatar_path ?? ""] ?? p?.avatar_url ?? null,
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
    [livePositions, peopleById, markerAvatars, staleMin, terrQ.data, locationNow],
  );
  const visibleEmployees = employees.filter((e) => isMemberLayerVisible(e.role, layers));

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
    for (const l of mapLeadRows ?? [])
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

  function toggleLayerPanel(key: MapCategory) {
    setWorkspaceOpen(false);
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
    setWorkspaceOpen(false);
    setPanel({ kind: "lead", id });
    navigate({ search: { lead: id }, replace: true });
  }
  function closePanel() {
    setPanel(null);
    navigate({ search: {}, replace: true });
  }
  function refresh() {
    void qc.invalidateQueries({ queryKey: ["leads"] });
    void qc.invalidateQueries({ queryKey: ["people"] });
    void qc.invalidateQueries({ queryKey: ["teams"] });
    void qc.invalidateQueries({ queryKey: ["secured-projects"] });
    void qc.invalidateQueries({ queryKey: ["territories"] });
    void qc.invalidateQueries({ queryKey: ["locations"] });
    void qc.invalidateQueries({ queryKey: ["map-activities"] });
    void qc.invalidateQueries({ queryKey: ["map-tasks"] });
    void qc.invalidateQueries({ queryKey: ["company-categories"] });
    toast.success("Map refreshed");
  }
  function toggleFullscreen() {
    // Keep popovers and sheets in the same document overlay stack in fullscreen.
    setCssFull((previous) => !previous);
  }

  const visibleIds = useMemo(() => new Set(leads.map((lead) => lead.id)), [leads]);
  const hasSettledFilters = deferred === filters && (!filters.followUps?.length || taskQ.isSuccess);
  useEffect(() => {
    if (
      panel?.kind === "lead" &&
      leadsQ.isSuccess &&
      !leadsQ.isFetching &&
      hasSettledFilters &&
      !visibleIds.has(panel.id)
    ) {
      setPanel(null);
      void navigate({ search: {}, replace: true });
    }
  }, [panel, navigate, leadsQ.isSuccess, leadsQ.isFetching, hasSettledFilters, visibleIds]);

  const selectedPosition =
    panel?.kind === "lead" ? mapped.find((l) => l.id === panel.id) : undefined;
  useEffect(() => {
    // Newly saved leads may arrive after the details panel has already opened.
    if (selectedPosition?.latitude != null && selectedPosition.longitude != null) {
      mapRef.current?.flyTo(selectedPosition.latitude, selectedPosition.longitude);
    }
  }, [selectedPosition?.id, selectedPosition?.latitude, selectedPosition?.longitude]);

  const filterCount =
    countActiveFilters({ ...filters, q: filters.q?.trim() }) +
    [
      filters.categories?.length,
      filters.ownerIds?.length,
      filters.teamIds?.length,
      filters.recent,
      filters.progress?.length,
      filters.minValue || filters.maxValue,
      filters.followUps?.length,
    ].filter(Boolean).length;
  const updateFilters = (patch: Partial<MapLeadFilters>) => {
    setFilters((previous) => ({ ...previous, ...patch }));
    setResultLimit(80);
  };
  function resetFilters() {
    setFilters({});
    setResultLimit(80);
  }
  function openWorkspace(next: string) {
    setOpenCategory(null);
    setTab(next);
    setWorkspaceOpen(true);
  }
  const { ownerIds, teamIds } = useMemo(() => {
    const ownerIds = new Set<string>();
    const teamIds = new Set<string>();
    for (const lead of mapLeadRows ?? []) {
      if (lead.owner_id) ownerIds.add(lead.owner_id);
      if (lead.team_id) teamIds.add(lead.team_id);
    }
    return { ownerIds, teamIds };
  }, [mapLeadRows]);
  const activePeople = useMemo(
    () =>
      (peopleQ.data ?? []).filter(
        (person) =>
          person.status === "active" &&
          (person.id === me.id ||
            ownerIds.has(person.id) ||
            me.isAdmin ||
            (person.primary_team_id != null && me.managedTeamIds.includes(person.primary_team_id))),
      ),
    [peopleQ.data, me.id, ownerIds, me.isAdmin, me.managedTeamIds],
  );
  const activeTeams = useMemo(
    () =>
      [...teamsById.values()].filter(
        (team) =>
          team.is_active &&
          (teamIds.has(team.id) ||
            me.isAdmin ||
            team.id === me.profile.primary_team_id ||
            me.managedTeamIds.includes(team.id)),
      ),
    [teamsById, teamIds, me.isAdmin, me.profile.primary_team_id, me.managedTeamIds],
  );
  // Once the scoped directory has refreshed, a removed selection cannot silently filter results.
  useEffect(() => {
    if (!leadsQ.isSuccess || !peopleQ.isSuccess || !teamsQ.isSuccess) return;
    setFilters((previous) => {
      const owners =
        previous.ownerIds?.filter((id) => activePeople.some((person) => person.id === id)) ?? [];
      const teams =
        previous.teamIds?.filter((id) => activeTeams.some((team) => team.id === id)) ?? [];
      return owners.length === (previous.ownerIds?.length ?? 0) &&
        teams.length === (previous.teamIds?.length ?? 0)
        ? previous
        : { ...previous, ownerIds: owners, teamIds: teams };
    });
  }, [activePeople, activeTeams, leadsQ.isSuccess, peopleQ.isSuccess, teamsQ.isSuccess]);

  function selectAssignments(group: "ownerIds" | "teamIds", ids: string[]) {
    updateFilters({ [group]: ids, ...(ids.length ? { unassigned: false } : {}) });
  }
  const teamOptions = activeTeams.map((team) => {
    const color = /^#[0-9a-f]{6}$/i.test(team.color) ? team.color : undefined;
    return {
      id: team.id,
      name: team.name,
      count: optionCounts.teams.get(team.id) ?? 0,
      icon: (
        <span
          aria-hidden="true"
          className="grid size-6 place-items-center rounded-md border-2 border-current text-[10px] font-bold"
          style={{ borderColor: color }}
        >
          {initials(team.name)}
        </span>
      ),
    };
  });
  const employeeOptions = activePeople.map((person) => ({
    id: person.id,
    name: personName(person),
    count: optionCounts.owners.get(person.id) ?? 0,
    icon: (
      <span aria-hidden="true">
        <PersonAvatar
          person={person}
          className="size-7"
          fallbackClassName={cn(
            "font-semibold text-white",
            AVATAR_COLORS[
              Array.from(person.id).reduce((sum, value) => sum + value.charCodeAt(0), 0) %
                AVATAR_COLORS.length
            ],
          )}
        />
      </span>
    ),
  }));
  const onlyMyLeads = filters.ownerIds?.length === 1 && filters.ownerIds[0] === me.id;
  const followUpUnavailable = !!filters.followUps?.length && taskQ.isError;

  const side = (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2">
        <h2 className="text-sm font-semibold">Map workspace</h2>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Close map workspace"
          onClick={() => setWorkspaceOpen(false)}
        >
          <X />
        </Button>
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
            {[...unmapped, ...mapped].slice(0, resultLimit).map((l, i) => (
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
                      <LeadHeading showCategory lead={l} logo={logos.data?.[l.id] ?? null} />
                      <LockedInIndicator lead={l} showValue={false} />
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
            {leads.length > resultLimit && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setResultLimit((limit) => limit + 80)}
              >
                Show more leads
              </Button>
            )}
          </TabsContent>
          <TabsContent value="filters" className="mt-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <Button variant="outline" size="sm" disabled={!filterCount} onClick={resetFilters}>
                Reset all filters
              </Button>
              <CompanyCategoryManager />
            </div>
            {categoriesQ.isError && <ErrorState error={categoriesQ.error} />}
            {categoryOptions.length > 0 && (
              <fieldset>
                <legend className="mb-1.5 text-xs font-medium">Company categories</legend>
                <div className="flex flex-wrap gap-1.5">
                  {categoryOptions.map((category) => (
                    <Button
                      key={category.id}
                      size="sm"
                      variant={filters.categories?.includes(category.id) ? "default" : "outline"}
                      aria-pressed={!!filters.categories?.includes(category.id)}
                      className="h-auto min-h-8 whitespace-normal px-2 text-left text-xs"
                      onClick={() =>
                        updateFilters({ categories: toggleChoice(filters.categories, category.id) })
                      }
                    >
                      {category.name} ({category.count})
                    </Button>
                  ))}
                </div>
              </fieldset>
            )}
            <BusinessRanges filters={filters} update={updateFilters} />
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={!!filters.recent}
                onCheckedChange={(recent) => updateFilters({ recent })}
              />{" "}
              Added in the last 7 days
            </label>
            <LeadFilterFields
              value={filters}
              onChange={(next) => {
                updateFilters({
                  ...next,
                  ...(next.unassigned ? { ownerIds: [], teamIds: [] } : {}),
                });
              }}
              territories={terrQ.data ?? []}
              assignmentFilters={
                <div className="space-y-2">
                  <MultiPick
                    label="Teams"
                    options={teamOptions.map((team) => ({ value: team.id, label: team.name }))}
                    value={filters.teamIds ?? []}
                    onChange={(ids) => selectAssignments("teamIds", ids)}
                  />
                  <MultiPick
                    label="Assigned employees"
                    options={employeeOptions.map((person) => ({
                      value: person.id,
                      label: person.name,
                    }))}
                    value={filters.ownerIds ?? []}
                    onChange={(ids) => selectAssignments("ownerIds", ids)}
                  />
                </div>
              }
              showSearch={false}
              showClear={false}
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
              <div
                key={k}
                className="flex items-center justify-between gap-2 rounded-lg border p-3"
              >
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  {k !== "leads" && k !== "activities" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      aria-label={`Browse ${label}`}
                      onClick={() => toggleLayerPanel(k)}
                    >
                      Browse
                    </Button>
                  )}
                  <Switch
                    checked={!!layers[k]}
                    onCheckedChange={(c) => setLayers((s) => ({ ...s, [k]: c }))}
                    aria-label={`Show ${label}`}
                  />
                </div>
              </div>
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
        onLocateCustomer={(lat, lng) => {
          closePanel();
          mapRef.current?.flyTo(lat, lng, 16);
        }}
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
        onShowRoute={onShowRoute}
      />
    ) : (
      <TerritoryPanel
        id={panel.id}
        onClose={closePanel}
        leadsInside={leads.filter((l) => l.territory_id === panel.id).length}
        onFilter={() => updateFilters({ territoryId: panel.id })}
      />
    ));

  return (
    <div
      className={cn("isolate flex h-full min-h-0 bg-background", cssFull && "fixed inset-0 z-40")}
    >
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
                travel={visibleTravel}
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
                onEmployeeClick={(id) => {
                  setTravel(null);
                  setPanel({ kind: "employee", id });
                }}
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

          <div className="pointer-events-none absolute inset-x-3 bottom-20 top-3 z-20 flex flex-col gap-2">
            <div className="flex shrink-0 flex-wrap items-start justify-between gap-2">
              <div className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-sm">
                <MapButton
                  label="Map results"
                  icon={<List />}
                  onClick={() => openWorkspace("results")}
                />
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground" />
                  <Input
                    className="h-10 bg-card pl-9 shadow-sm"
                    value={filters.q ?? ""}
                    onChange={(e) => updateFilters({ q: e.target.value })}
                    placeholder="Search leads"
                    aria-label="Search leads"
                  />
                </div>
                <MapButton
                  label="Add lead"
                  icon={<Plus />}
                  onClick={() => {
                    setCoords(null);
                    setAddOpen(true);
                  }}
                />
              </div>
              {mode === "browse" && (
                <div className="pointer-events-auto max-w-full basis-full sm:basis-auto [&>section]:ml-auto">
                  {me.isAdmin && <CompanySalesSummary />}
                </div>
              )}
            </div>
            {visibleTravel && (
              <button
                className="pointer-events-auto self-center rounded-md border bg-card px-2 py-1 text-xs"
                onClick={() => setTravel(null)}
              >
                Clear travel route
              </button>
            )}
            <div className="flex min-h-0 flex-1 items-start justify-between gap-4">
              <div className="flex h-full min-h-0 flex-col items-start gap-2">
                <div
                  className="pointer-events-auto flex shrink-0 flex-col gap-1.5"
                  role="group"
                  aria-label="Map zoom"
                >
                  <MapButton
                    label="Zoom in"
                    icon={<Plus />}
                    onClick={() => mapRef.current?.zoomIn()}
                  />
                  <MapButton
                    label="Zoom out"
                    icon={<Minus />}
                    onClick={() => mapRef.current?.zoomOut()}
                  />
                </div>
                <div
                  id={categoryControlId}
                  className={cn(
                    "min-h-0 flex-1",
                    openCategory ? "hidden" : mobileControlsOpen ? "flex" : "hidden map-wide:flex",
                  )}
                >
                  <MapIconRail
                    label="Categories"
                    wrap
                    tooltipSide="right"
                    selected={filters.categories ?? []}
                    items={categoryOptions.map(({ icon, ...category }) => {
                      const Icon = categoryIcon(icon);
                      return { ...category, icon: <Icon aria-hidden="true" /> };
                    })}
                    onToggle={(id) =>
                      updateFilters({ categories: toggleChoice(filters.categories, id) })
                    }
                  />
                </div>
              </div>

              <div
                className="flex max-h-full min-h-0 shrink-0 flex-col items-center gap-2 overflow-y-auto overscroll-y-contain px-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                data-testid="map-right-rail"
              >
                <div
                  className="pointer-events-auto flex shrink-0 flex-col items-center gap-1.5 rounded-lg p-0.5"
                  role="group"
                  aria-label="Map tools and filters"
                >
                  <div className="shrink-0 map-wide:hidden">
                    <MapButton
                      label={mobileControlsOpen ? "Hide map controls" : "Show map controls"}
                      icon={mobileControlsOpen ? <PanelRightClose /> : <PanelRightOpen />}
                      active={mobileControlsOpen}
                      expanded={mobileControlsOpen}
                      controls={`${categoryControlId} ${directoryControlId} ${businessControlId}`}
                      detail={
                        !mobileControlsOpen && filterCount
                          ? `${filterCount} active ${filterCount === 1 ? "filter" : "filters"}`
                          : undefined
                      }
                      badge={mobileControlsOpen ? 0 : filterCount}
                      onClick={() => setMobileControlsOpen((open) => !open)}
                    />
                  </div>
                  <MapButton
                    label="Advanced filters"
                    icon={<SlidersHorizontal />}
                    active={tab === "filters" && workspaceOpen}
                    detail={filterCount ? `${filterCount} active` : undefined}
                    badge={filterCount}
                    onClick={() => openWorkspace("filters")}
                  />
                  <MapMenu
                    label="Map tools"
                    icon={<Settings2 />}
                    active={mode === "pick" || cssFull}
                  >
                    <div className="grid gap-1 [&>button]:justify-start [&>button]:px-2">
                      <Button variant="ghost" size="sm" onClick={toggleFullscreen}>
                        {cssFull ? <Shrink /> : <Expand />}
                        {cssFull ? "Exit fullscreen" : "Fullscreen map"}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => mapRef.current?.locate()}>
                        <Locate /> My current location
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          if (mapLeads.length && layers.leads) mapRef.current?.fitLeads();
                          else toast.info("No visible lead markers to fit");
                        }}
                      >
                        <ScanSearch /> Fit all matching leads
                      </Button>
                      <Button variant="ghost" size="sm" onClick={refresh}>
                        <RefreshCw /> Refresh map
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setMode((m) => (m === "pick" ? "browse" : "pick"))}
                      >
                        <MapPinPlus />{" "}
                        {mode === "pick" ? "Cancel picking" : "Add lead at a map point"}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => openWorkspace("layers")}>
                        <Layers /> Map layers and style
                      </Button>
                    </div>
                  </MapMenu>
                  <div
                    id={businessControlId}
                    className={cn(
                      "shrink-0 flex-col gap-1.5",
                      mobileControlsOpen ? "flex" : "hidden map-wide:flex",
                    )}
                  >
                    <MapButton
                      label="My leads"
                      icon={<UserCheck />}
                      active={onlyMyLeads}
                      onClick={() => selectAssignments("ownerIds", onlyMyLeads ? [] : [me.id])}
                    />
                    <MapButton
                      label="Locked-in projects"
                      icon={<LockKeyhole />}
                      active={filters.lockIn === "locked"}
                      onClick={() =>
                        updateFilters({
                          lockIn: filters.lockIn === "locked" ? undefined : "locked",
                        })
                      }
                    />
                    <MapMenu
                      label="Business filters"
                      icon={<ListFilter />}
                      active={
                        !!(
                          filters.unassigned ||
                          filters.recent ||
                          filters.priorities?.length ||
                          filters.statuses?.length ||
                          filters.progress?.length ||
                          filters.followUps?.length ||
                          filters.minValue ||
                          filters.maxValue
                        )
                      }
                    >
                      <BusinessSwitches filters={filters} update={updateFilters} />
                      <div className="mt-2 border-t pt-2">
                        <BusinessRanges filters={filters} update={updateFilters} includeStatuses />
                      </div>
                    </MapMenu>
                  </div>
                </div>
                <div
                  id={directoryControlId}
                  className={cn(
                    "shrink-0 flex-col gap-2 rounded-lg",
                    openCategory ? "hidden" : mobileControlsOpen ? "flex" : "hidden map-wide:flex",
                  )}
                >
                  <MapIconRail
                    label="Teams"
                    tooltipSide="left"
                    items={teamOptions}
                    selected={filters.teamIds ?? []}
                    onToggle={(id) =>
                      selectAssignments("teamIds", toggleChoice(filters.teamIds, id))
                    }
                  />
                  <MapIconRail
                    label="Employees"
                    tooltipSide="left"
                    items={employeeOptions}
                    selected={filters.ownerIds ?? []}
                    onToggle={(id) =>
                      selectAssignments("ownerIds", toggleChoice(filters.ownerIds, id))
                    }
                  />
                </div>
              </div>
            </div>
          </div>
          {openCategory && (
            <MapCategoryPanel
              key={openCategory}
              category={openCategory}
              mobile={isMobile}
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
          {mode === "browse" && (
            <div className="pointer-events-none absolute inset-x-3 bottom-7 z-20 flex justify-center">
              <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs shadow-sm">
                <span role="status">
                  {leadsQ.isError
                    ? "Map leads unavailable"
                    : leadsQ.isPending ||
                        (!hasSettledFilters && filters.followUps?.length && !followUpUnavailable)
                      ? "Updating map…"
                      : followUpUnavailable
                        ? "Follow-ups unavailable"
                        : !leads.length
                          ? "No leads match"
                          : `${mapped.length} on map${unmapped.length ? ` · ${unmapped.length} unmapped` : ""}`}
                </span>
                {filterCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={resetFilters}
                  >
                    Reset ({filterCount})
                  </Button>
                )}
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
        <aside className="w-[min(50vw,680px)] min-w-[460px] max-w-[66vw] shrink-0 resize-x overflow-auto border-l bg-card">
          {panelContent}
        </aside>
      )}
      {sheetDetails && (
        <>
          <Sheet open={!!panel} onOpenChange={(o) => !o && closePanel()}>
            <SheetContent
              side="bottom"
              className="h-dvh overflow-hidden p-0 sm:ml-auto sm:h-dvh sm:w-[640px] sm:max-w-full [&>button]:hidden"
            >
              <SheetTitle className="sr-only">Details</SheetTitle>
              {panelContent}
            </SheetContent>
          </Sheet>
        </>
      )}

      <Sheet open={workspaceOpen} onOpenChange={setWorkspaceOpen}>
        <SheetContent
          side={isMobile ? "bottom" : "right"}
          className="flex h-[min(76dvh,48rem)] flex-col overflow-hidden rounded-t-2xl p-0 pb-[env(safe-area-inset-bottom)] lg:h-dvh lg:w-[380px] lg:max-w-[380px] lg:rounded-none [&>button]:hidden"
        >
          <SheetTitle className="sr-only">Map workspace</SheetTitle>
          {side}
        </SheetContent>
      </Sheet>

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
  onShowRoute,
}: {
  id: string;
  onClose: () => void;
  onShowRoute: (route: MapTravel | null, employeeId: string) => void;
  loc:
    | { recordedAt: string; stale: boolean; lat: number; lng: number; accuracy: number | null }
    | undefined;
}) {
  const { data: people = [] } = usePeople();
  const teams = useTeamsMap();
  const showTravel = useCallback(
    (route: MapTravel | null) => onShowRoute(route, id),
    [onShowRoute, id],
  );
  const p = people.find((x) => x.id === id);
  const { data: schedule } = useTrackingSettings();
  const sharing = p?.location_sharing;
  const today = useQuery({
    queryKey: ["locations", "today", id],
    queryFn: () =>
      crmRpc<{
        motion: string | null;
        diagnostic: string | null;
        stop_started_at: string | null;
        meters: number;
        confirmed_visits: number;
      }>("crm_employee_location_today", { _employee: id }),
  });

  return (
    <div className="h-full space-y-3 overflow-y-auto p-4">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
        <div>
          <p className="text-xs uppercase tracking-[0.12em] text-muted-foreground">Employee</p>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <PersonAvatar person={p} />
            {personName(p)}
          </h2>
          <p className="text-sm capitalize text-muted-foreground">
            {p?.role} · {teams.get(p?.primary_team_id ?? "")?.name ?? "No team"}
          </p>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel">
          <X />
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {!sharing
          ? "Sharing disabled"
          : schedule && !inTrackingHours(schedule)
            ? "Outside working hours"
            : today.data?.diagnostic === "permission_denied"
              ? "Location permission denied"
              : today.data?.diagnostic === "gps_unavailable"
                ? "GPS unavailable"
                : today.data?.diagnostic === "invalid_reading"
                  ? "GPS reading rejected"
                  : !loc
                    ? "No recent GPS update · Employee may be offline"
                    : loc.stale
                      ? "Stale · Last known location"
                      : "Location sharing active"}
      </p>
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
      {today.data && (
        <dl>
          <KV label="Movement">
            {(
              {
                stationary: "Stationary",
                possibly_moving: "Possibly moving",
                stale: "Stale",
              } as Record<string, string>
            )[today.data.motion ?? ""] ?? "Unknown"}
          </KV>
          {loc &&
            !loc.stale &&
            today.data.motion === "stationary" &&
            today.data.stop_started_at && (
              <KV label="At location">
                <TimeAgo date={today.data.stop_started_at} />
              </KV>
            )}
          <KV label="Estimated travel today">{(today.data.meters / 1000).toFixed(2)} km</KV>
          <KV label="Confirmed visits today">{today.data.confirmed_visits}</KV>
        </dl>
      )}
      <TravelHistory userId={id} onShow={showTravel} />
      <Button size="sm" variant="outline" onClick={onClose}>
        Return to map
      </Button>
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
