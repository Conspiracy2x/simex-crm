import { VehicleMapIcons } from "@/components/crm/vehicle-workspace";
import { mapGivenName } from "@/lib/office-attendance";
import { mapDirectory, mapProfileGroups } from "@/lib/map-profile-groups";
import { displayTaskTitle, linkedCustomerName } from "@/lib/task-display";
import { useMapDashboardFit } from "@/hooks/use-map-dashboard-fit";
import { profileAvatarOptions, visibleProfileAvatar } from "@/hooks/use-profile-avatar";
import { MemberMapActivity, ReportingTeamActivity } from "@/components/crm/member-map-activity";
import { CustomerVisits } from "@/components/crm/customer-workspace";
import { ReportingManager } from "@/components/crm/reporting-manager";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { useCustomerLogos } from "@/lib/customer-logos";
import {
  isMemberLayerVisible,
  isTaskLayerVisible,
  toggleMapCategory,
  type MapCategory,
} from "@/lib/map-layer-rules";
import { MapLeadSearch } from "@/components/crm/map-lead-search";
import {
  MapButton,
  MapFilterGrid,
  MapIconRail,
  MapMenu,
} from "@/components/crm/map-floating-controls";
import { PersonAvatar } from "@/components/crm/person-avatar";
import { BusinessRanges, BusinessSwitches } from "@/components/crm/map-business-filters";
import { CompanyCategoryManager } from "@/components/crm/company-category-manager";
import { useCompanyCategories } from "@/hooks/use-company-categories";
import { categoryIcon, categoryKey, UNCATEGORIZED } from "@/lib/company-categories";
import {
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
import { latestMemberPositions } from "@/lib/member-location-visibility";
import {
  DEFAULT_MAP_PREFERENCES,
  mapPreferenceKey,
  readMapPreferences,
  saveMapPreferences,
  scopeMapFilters,
  type MapStyle,
} from "@/lib/map-preferences";
import { useLocationClock } from "@/hooks/use-location-clock";
import { createFileRoute, ClientOnly, Link } from "@tanstack/react-router";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useCallback,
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
  ChevronDown,
  Crosshair,
  Expand,
  SlidersHorizontal,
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
  Crown,
  UserRound,
  CalendarCheck,
  MapPin,
  Hexagon,
  Route as RouteIcon,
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
  recentLeadsQueryOptions,
  territoriesQueryOptions,
} from "@/hooks/use-leads";
import type { CrmMapHandle, MapEmployee, MapLayers, MapMode } from "@/components/map/types";
import { DailyTaskBoard } from "@/components/crm/daily-task-board";
import { visitRecency } from "@/lib/map-workspace";
import { MapPipeline } from "@/components/crm/sales-pipeline";
import { MapRecentActivity } from "@/components/crm/map-recent-activity";
import { CompanySalesSummary } from "@/components/crm/company-sales-summary";
import { TravelHistory, type MapTravel } from "@/components/crm/travel-history";
import {
  crmRpc,
  crmTable,
  dhakaTime,
  inTrackingHours,
  type CustomerLocation,
} from "@/lib/customer-workflows";
import { useTrackingSettings } from "@/hooks/use-location-sharing";
import { LeadHeading } from "@/components/crm/lead-heading";
import { LeadDetail } from "@/components/crm/lead-detail";
import { LeadFormDialog } from "@/components/crm/lead-form";
import { LeadFilterFields, MultiPick, countActiveFilters } from "@/components/crm/lead-filters";
import { ErrorState, Loading, StatusBadge, TimeAgo, KV } from "@/components/crm/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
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
  | { kind: "lead"; id: string; source?: "search" | "recent"; markerId?: string }
  | { kind: "employee"; id: string }
  | { kind: "territory"; id: string }
  | null;

function MapPage() {
  const me = useMe();
  const identity = mapPreferenceKey(me.profile.organization_id, me.id);
  return (
    <ClientOnly fallback={<Loading label="Loading map…" className="h-full" />}>
      <MapWorkspace key={identity} preferenceKey={identity} />
    </ClientOnly>
  );
}

function MapWorkspace({ preferenceKey }: { preferenceKey: string }) {
  const me = useMe();
  const [initial] = useState(() => {
    try {
      return readMapPreferences(window.localStorage, preferenceKey);
    } catch {
      return DEFAULT_MAP_PREFERENCES;
    }
  });
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const isMobile = useIsMobile(1024);
  const sheetDetails = useIsMobile(1280);
  const mapRef = useRef<CrmMapHandle>(null);
  const mapViewport = useRef<HTMLDivElement>(null);
  const dashboardFit = useMapDashboardFit();
  const [mapReady, setMapReady] = useState(false);
  const attachMap = useCallback((handle: CrmMapHandle | null) => {
    mapRef.current = handle;
    if (handle) setMapReady(true);
  }, []);
  useEffect(() => {
    const viewport = mapViewport.current;
    const attribution = viewport?.querySelector(".leaflet-control-attribution");
    const searchBar = viewport?.querySelector(".map-search-row");
    const toolbar = viewport?.querySelector(".map-toolbar-surface");
    if (!mapReady || !viewport || !attribution || !toolbar) return;
    // Custom map credits and a scrolling toolbar can change the space the bottom overlays need.
    const update = () => {
      viewport.style.setProperty(
        "--map-search-height",
        (searchBar?.getBoundingClientRect().height ?? 40) + "px",
      );
      viewport.style.setProperty(
        "--map-attribution-width",
        `${Math.ceil(attribution.getBoundingClientRect().width)}px`,
      );
      viewport.style.setProperty(
        "--map-attribution-height",
        `${Math.ceil(attribution.getBoundingClientRect().height)}px`,
      );
      viewport.style.setProperty(
        "--map-toolbar-width",
        `${Math.ceil(toolbar.getBoundingClientRect().width)}px`,
      );
      viewport.style.setProperty(
        "--map-toolbar-height",
        `${Math.ceil(toolbar.getBoundingClientRect().height)}px`,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(attribution);
    observer.observe(toolbar);
    if (searchBar) observer.observe(searchBar);
    update();
    return () => {
      observer.disconnect();
      viewport.style.removeProperty("--map-attribution-width");
      viewport.style.removeProperty("--map-attribution-height");
      viewport.style.removeProperty("--map-toolbar-height");
      viewport.style.removeProperty("--map-toolbar-width");
    };
  }, [mapReady]);
  const { data: org } = useOrgSettings();
  const peopleQ = usePeople();
  const teamsQ = useTeams();
  const people = useMemo(() => mapDirectory(peopleQ.data ?? EMPTY_PEOPLE, me), [peopleQ.data, me]);
  const reportingQ = useMapReporting();
  const [visitReview, setVisitReview] = useState(false);
  const [managerFilter, setManagerFilter] = useState<string | null>(null);
  const reporting = useMemo(
    () => new Map(reportingQ.data?.map((row) => [row.id, row.manager_id])),
    [reportingQ.data],
  );
  const scopedProfiles = people.filter((person) => reporting.has(person.id));
  const {
    managers,
    admins,
    employees: eligibleEmployees,
  } = mapProfileGroups(people, reporting, managerFilter);
  const bottomProfileGroups = [
    { label: "Admins", people: admins },
    { label: "Employees", people: eligibleEmployees },
  ];

  const teamsById = useMemo(
    () => new Map(teamsQ.data?.map((team) => [team.id, team])),
    [teamsQ.data],
  );
  const [filterChoices, setFilters] = useState<MapLeadFilters>(initial.filters);
  const categoriesQ = useCompanyCategories();
  const [layers, setLayers] = useState<MapLayers>(initial.layers);
  const [employeeToLocate, setEmployeeToLocate] = useState<{ id: string } | null>(null);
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
  const [workspaceOpen, setWorkspaceOpen] = useState(initial.filtersOpen);
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  useEffect(() => {
    if (!mobileControlsOpen) return;
    const wide = matchMedia("(width >= 48rem) and ((height > 31.25rem) or (pointer: fine))");
    const closeOnDesktop = () => {
      if (wide.matches) setMobileControlsOpen(false);
    };
    wide.addEventListener("change", closeOnDesktop);
    closeOnDesktop();
    return () => wide.removeEventListener("change", closeOnDesktop);
  }, [mobileControlsOpen]);
  const mapControlId = useId();
  const mobileControlId = `${mapControlId}-mobile-controls`;
  const [resultLimit, setResultLimit] = useState(80);
  const [cssFull, setCssFull] = useState(false);
  const [tab, setTab] = useState(initial.filtersOpen ? "filters" : "results");
  const [style, setStyle] = useState<MapStyle>(initial.style);
  const filtersOpen = workspaceOpen && tab === "filters";
  const { categories: savedCategories, ownerIds: savedOwners, teamIds: savedTeams } = filterChoices;
  useEffect(() => {
    try {
      saveMapPreferences(window.localStorage, preferenceKey, {
        layers,
        style,
        mobileControlsOpen: false,
        filtersOpen,
        taskScope: me.isAdmin || me.isManager ? "managed" : "mine",
        filters: { categories: savedCategories, ownerIds: savedOwners, teamIds: savedTeams },
      });
    } catch {
      // Access to localStorage itself can be disabled by the browser.
    }
  }, [
    preferenceKey,
    layers,
    style,
    filtersOpen,
    me.isAdmin,
    me.isManager,
    savedCategories,
    savedOwners,
    savedTeams,
  ]);

  const leadsQ = useQuery(allMapLeadsOptions);
  const recentLeadsQ = useQuery(recentLeadsQueryOptions(me.profile.organization_id, me.id));
  const mapLeadRows = leadsQ.data;
  const terrQ = useQuery(territoriesQueryOptions);
  const locQ = useQuery({
    ...latestLocationsQueryOptions,
    enabled: me.isActive,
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
    enabled: !!layers.tasks || !!layers.siteVisits || !!filterChoices.followUps?.length,
    queryFn: async ({ signal }) => {
      const size = 500;
      const base = () =>
        supabase
          .from("tasks")
          .select("*, lead:leads!tasks_lead_id_fkey(id,name,company_name,latitude,longitude)")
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
              label: `${t.kind === "site_visit" ? "Site visit" : "Task"}: ${displayTaskTitle(t, linkedCustomerName(lead))}${t.due_at ? ` · ${new Date(t.due_at).toLocaleString()}` : ""}`,
              kind: t.kind === "site_visit" ? ("site_visit" as const) : ("task" as const),
            },
          ];
        }),
    [taskQ.data, layers],
  );
  useEffect(() => {
    if (search.lead) {
      const id = search.lead;
      setPanel((current) =>
        current?.kind === "lead" && current.id === id ? current : { kind: "lead", id },
      );
    }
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
    () => new Map((locationsQ.data ?? []).map((location) => [location.lead_id, location])),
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
  // Scope persisted selections to the current data without erasing the stored choices.
  const availableFilterIds = useMemo(
    () => ({
      categories: new Set([
        ...(categoriesQ.data ?? [])
          .filter((category) => category.active && availableCounts.has(category.id))
          .map((category) => category.id),
        ...(availableCounts.has(UNCATEGORIZED) ? [UNCATEGORIZED] : []),
      ]),
      ownerIds: new Set(activePeople.map((person) => person.id)),
      teamIds: new Set(activeTeams.map((team) => team.id)),
    }),
    [categoriesQ.data, availableCounts, activePeople, activeTeams],
  );
  const filters = useMemo(
    () => scopeMapFilters(filterChoices, availableFilterIds),
    [filterChoices, availableFilterIds],
  );
  const deferred = useDeferredValue(filters);
  const filterTime = deferred.recent || deferred.followUps?.length ? currentTime : 0;
  const waitingForSavedFilters = Boolean(
    (savedCategories?.length && (categoriesQ.isPending || locationsQ.isPending)) ||
    (savedOwners?.length && peopleQ.isPending) ||
    (savedTeams?.length && teamsQ.isPending),
  );
  const leads = useMemo(() => {
    if (waitingForSavedFilters) return [];
    const match = mapLeadPredicate(deferred, filterTime, followUpTasks);
    return (mapLeadRows ?? []).filter(match);
  }, [mapLeadRows, deferred, filterTime, followUpTasks, waitingForSavedFilters]);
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
      .filter((item) => item.active && availableCounts.has(item.id))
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
  const [historyEmployee, setHistoryEmployee] = useState<string | null>(null);
  const historyPeople = useMemo(
    () => people.filter((person) => reporting.has(person.id) && person.location_sharing),
    [people, reporting],
  );
  const historyAllowed = historyPeople.some((person) => person.id === historyEmployee);
  useEffect(() => {
    if (historyEmployee && !historyAllowed) {
      setHistoryEmployee(null);
      setTravel(null);
    }
  }, [historyEmployee, historyAllowed]);

  function closeTravelHistory() {
    setHistoryEmployee(null);
    setTravel(null);
  }

  function openTravelHistory(employeeId: string) {
    closePanel();
    setOpenCategory(null);
    setTravel(null);
    setHistoryEmployee(employeeId);
  }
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
  const lastVisits = useQuery({
    queryKey: ["crm-last-visits", me.profile.organization_id, me.id],
    queryFn: ({ signal }) =>
      crmRpc<{ lead_id: string; location_id: string | null; latest: string }[]>(
        "crm_map_last_visits",
        {},
        signal,
      ),
  });
  const visitTimes = useMemo(
    () => new Map(lastVisits.data?.map((row) => [row.location_id ?? row.lead_id, row.latest])),
    [lastVisits.data],
  );
  const locationNow = useLocationClock(locQ.data ?? EMPTY_LOCATIONS);
  const visitDay = Math.floor((locationNow + 6 * 3600000) / 86400000) * 86400000;
  const mapLeads = useMemo(() => {
    const base = (lead: (typeof leads)[number]) => ({
      name: lead.company_name?.trim() || lead.name,
      visitAt: visitTimes.get(lead.id),
      lastVisit: lastVisits.data ? visitRecency(visitTimes.get(lead.id), visitDay) : undefined,
      status: lead.status,
      priority: lead.priority,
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
            visitAt: visitTimes.get(location.id),
            lastVisit: lastVisits.data
              ? visitRecency(visitTimes.get(location.id), visitDay)
              : undefined,
            name: `${base(lead).name} · ${location.name}`,
            lat: location.latitude,
            lng: location.longitude,
          },
        ];
      }),
    ];
  }, [mapped, categoryMetadata, locationsQ.data, lastVisits.data, visitTimes, visitDay]);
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
  const peopleById = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const livePositions = useMemo(
    () =>
      !trackingSchedule || !locationNow || !inTrackingHours(trackingSchedule, new Date(locationNow))
        ? []
        : latestMemberPositions(
            (locQ.isError ? [] : (locQ.data ?? [])).filter((location) => {
              const person = peopleById.get(location.user_id);
              return (
                location.is_sharing &&
                person?.status === "active" &&
                !!person.role &&
                person.location_sharing &&
                (person.id === me.id ||
                  me.isAdmin ||
                  (!!person.primary_team_id && me.managedTeamIds.includes(person.primary_team_id)))
              );
            }),
            locationNow,
          ),
    [
      locQ.data,
      locQ.isError,
      locationNow,
      peopleById,
      trackingSchedule,
      me.id,
      me.isAdmin,
      me.managedTeamIds,
    ],
  );
  const avatarPaths = [
    ...new Set(
      livePositions
        .map((location) => peopleById.get(location.user_id)?.avatar_path)
        .filter((path): path is string => !!path),
    ),
  ];
  const markerAvatars = useQueries({
    queries: avatarPaths.map((path) => profileAvatarOptions(me.id, path)),
    combine: (results) =>
      Object.fromEntries(
        avatarPaths.map((path, index) => [
          path,
          visibleProfileAvatar(path, undefined, results[index]),
        ]),
      ),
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
          avatarUrl: p?.avatar_path
            ? (markerAvatars[p.avatar_path] ?? null)
            : (p?.avatar_url ?? null),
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
  const visibleEmployees = useMemo(
    () =>
      employees.filter(
        (employee) =>
          reporting.has(employee.id) &&
          employee.id !== historyEmployee &&
          (!managerFilter ||
            employee.id === managerFilter ||
            reporting.get(employee.id) === managerFilter) &&
          isMemberLayerVisible(employee.role, layers),
      ),
    [employees, historyEmployee, layers, managerFilter, reporting],
  );
  const freshEmployees = employees.filter((employee) => !employee.stale).length;
  const employeeLayerSummary = locQ.isError
    ? "Locations unavailable"
    : locQ.isPending
      ? "Checking locations…"
      : `${freshEmployees} sharing a fresh location`;
  const employeeVisibility =
    layers.employees && layers.managers
      ? "Shown"
      : layers.employees || layers.managers
        ? "Partially shown"
        : "Hidden";

  function locateEmployee(id: string, enableLayer = false) {
    const employee = employees.find((entry) => entry.id === id);
    if (!employee) {
      toast.info("No recent authorized location is available for this employee.");
      return;
    }
    if (!enableLayer && !isMemberLayerVisible(employee.role, layers)) {
      toast.info("This employee’s location layer is hidden.", {
        action: { label: "Enable and locate", onClick: () => locateEmployeeRef.current(id, true) },
      });
      return;
    }
    if (enableLayer) {
      const layer = employee.role === "manager" ? "managers" : "employees";
      setLayers((current) => ({ ...current, [layer]: true }));
    }
    closeTravelHistory();
    openEmployee(id);
    setEmployeeToLocate({ id });
  }

  // Recenter after React commits the visibility change and Leaflet adds the employee marker.
  useEffect(() => {
    if (employeeToLocate) mapRef.current?.centerOnEmployee(employeeToLocate.id);
  }, [employeeToLocate]);

  function openEmployee(id: string) {
    if (me.isAdmin && managers.some((p) => p.id === id)) setManagerFilter(id);
    setMobileControlsOpen(false);
    setSelectedRecord(null);
    setOpenCategory(null);
    if (search.lead) void navigate({ search: {}, replace: true });
    setPanel({ kind: "employee", id });
  }
  // Toast actions can run after a change in consent, permissions, or working hours.
  const locateEmployeeRef = useRef(locateEmployee);
  locateEmployeeRef.current = locateEmployee;

  // Records behind each toolbar category, built only from data this user can already read.
  const memberRows = useMemo((): MemberRow[] => {
    if (openCategory !== "employees" && openCategory !== "managers") return [];
    const wantManagers = openCategory === "managers";
    const located = new Map(employees.map((e) => [e.id, e]));
    return people
      .filter(
        (p) =>
          p.status === "active" &&
          (p.role === "manager") === wantManagers &&
          (wantManagers || p.role === "employee" || p.role === "admin") &&
          reporting.has(p.id) &&
          (wantManagers || !managerFilter || reporting.get(p.id) === managerFilter),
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
  }, [openCategory, employees, people, reporting, teamsById, managerFilter]);
  const taskRows = useMemo((): TaskRow[] => {
    if (openCategory !== "tasks" && openCategory !== "siteVisits") return [];
    return (taskQ.data ?? [])
      .filter((t) => (openCategory === "siteVisits") === (t.kind === "site_visit"))
      .map((t) => {
        const lead = t.lead;
        return {
          task: t,
          leadName: linkedCustomerName(lead),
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

  function browseMembers(key: "employees" | "managers") {
    closeTravelHistory();
    if (panel?.kind === "employee") closePanel();
    setWorkspaceOpen(false);
    setOpenCategory(openCategory === key ? null : key);
    setSelectedRecord(null);
  }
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
    if (openCategory === "managers" || openCategory === "employees") {
      openEmployee(id);
      return;
    }
    if (openCategory === "territories") {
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
    if (
      openCategory &&
      openCategory !== "employees" &&
      openCategory !== "managers" &&
      !layers[openCategory]
    )
      setOpenCategory(null);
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

  function openLead(id: string, source?: "search" | "recent", markerId = id) {
    closeTravelHistory();
    setWorkspaceOpen(false);
    setPanel({ kind: "lead", id, markerId, ...(source ? { source } : {}) });
    if (source === "search") updateFilters({ q: "" });
    void navigate({ search: { lead: id }, replace: true });
  }
  function closePanel() {
    setPanel(null);
    navigate({ search: {}, replace: true });
  }
  function refresh() {
    void qc.invalidateQueries({ queryKey: ["leads"] });
    void qc.invalidateQueries({ queryKey: ["people"] });
    void qc.invalidateQueries({ queryKey: ["teams"] });
    void qc.invalidateQueries({ queryKey: ["crm-pipeline"] });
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
  const hasSettledFilters =
    !waitingForSavedFilters &&
    deferred === filters &&
    (!filters.followUps?.length || taskQ.isSuccess);
  useEffect(() => {
    if (
      panel?.kind === "lead" &&
      panel.source !== "recent" &&
      leadsQ.isSuccess &&
      !leadsQ.isFetching &&
      hasSettledFilters &&
      (panel.source === "search"
        ? !mapLeadRows?.some((lead) => lead.id === panel.id)
        : !visibleIds.has(panel.id))
    ) {
      setPanel(null);
      void navigate({ search: {}, replace: true });
    }
  }, [
    panel,
    navigate,
    leadsQ.isSuccess,
    leadsQ.isFetching,
    hasSettledFilters,
    visibleIds,
    mapLeadRows,
  ]);

  const selectedPosition =
    panel?.kind === "lead"
      ? ((panel.source ? mapLeadRows : mapped)?.find((lead) => lead.id === panel.id) ??
        (panel.source === "recent"
          ? recentLeadsQ.data?.rows.find((lead) => lead.id === panel.id)
          : undefined))
      : undefined;
  const alternatePosition =
    selectedPosition && !hasMapPosition(selectedPosition)
      ? locationsQ.data?.find(
          (location) => location.lead_id === selectedPosition.id && hasMapPosition(location),
        )
      : undefined;
  const position =
    selectedPosition && hasMapPosition(selectedPosition) ? selectedPosition : alternatePosition;
  const searchSelection = panel?.kind === "lead" && !!panel.source;
  const markerAvailable =
    !!position && layers.leads && mapLeads.some((lead) => lead.id === position.id);
  const focusedSearch = useRef<string | null>(null);
  const positionId = position?.id;
  const latitude = position?.latitude;
  const longitude = position?.longitude;
  useEffect(() => {
    if (searchSelection) return;
    focusedSearch.current = null;
    if (latitude != null && longitude != null) mapRef.current?.flyTo(latitude, longitude);
  }, [mapReady, searchSelection, positionId, latitude, longitude]);

  useEffect(() => {
    if (
      !searchSelection ||
      !hasSettledFilters ||
      !positionId ||
      !mapRef.current ||
      latitude == null ||
      longitude == null ||
      focusedSearch.current === positionId
    )
      return;
    focusedSearch.current = positionId;
    mapRef.current.centerOnLead(latitude, longitude, markerAvailable ? positionId : null);
    if (!markerAvailable)
      toast.info("Lead opened. Its marker is hidden by the current map filters or layers.");
  }, [
    mapReady,
    panel,
    searchSelection,
    positionId,
    latitude,
    longitude,
    hasSettledFilters,
    markerAvailable,
  ]);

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
  function resetMapPreferences() {
    resetFilters();
    setLayers(DEFAULT_MAP_PREFERENCES.layers);
    setStyle(DEFAULT_MAP_PREFERENCES.style);
    setMobileControlsOpen(false);
    setHiddenTerritories(new Set());
    closeTravelHistory();
    toast.success("Default map preferences restored");
  }
  function openWorkspace(next: string) {
    setMobileControlsOpen(false);
    setSelectedRecord(null);
    setOpenCategory(null);
    setTab(next);
    setWorkspaceOpen(true);
  }
  function selectAssignments(group: "ownerIds" | "teamIds", ids: string[]) {
    updateFilters({ [group]: ids, ...(ids.length ? { unassigned: false } : {}) });
  }
  const categoryButtons = categoryOptions.map(({ icon, ...category }) => {
    const Icon = categoryIcon(icon);
    return { ...category, icon: <Icon aria-hidden="true" /> };
  });
  function toggleCompanyCategory(id: string) {
    updateFilters({ categories: toggleChoice(filters.categories, id) });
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
  const employeeOptions = activePeople
    .filter((person) => person.role === "admin" || person.role === "employee")
    .map((person) => ({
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
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {leadCode(l.lead_number)}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <StatusBadge status={l.status} className="py-0 text-[11px]" />
                    {l.source && (
                      <span title={l.source} className="truncate text-xs text-muted-foreground">
                        {l.source}
                      </span>
                    )}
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
                ["managers", "Manager locations", layers.managers ? "Shown" : "Hidden"],
                ["siteVisits", "Site visits", "Scheduled, located leads"],
                ["tasks", "Tasks", "Located leads"],
                [
                  "employees",
                  "Employee locations",
                  `${layers.employees ? "Shown" : "Hidden"} · ${employeeLayerSummary}`,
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
                      onClick={() =>
                        k === "employees" || k === "managers"
                          ? browseMembers(k)
                          : toggleLayerPanel(k)
                      }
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
            <Button variant="outline" size="sm" onClick={resetMapPreferences}>
              Reset to Default
            </Button>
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
                Blue outline · Employee location. Green dot · Fresh. Muted outline · Stale.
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
    panel.kind !== "employee" &&
    (panel.kind === "lead" ? (
      <LeadDetail
        key={panel.id}
        leadId={panel.id}
        visitLabel={
          lastVisits.data
            ? [
                visitRecency(visitTimes.get(panel.markerId ?? panel.id), locationNow),
                visitTimes.has(panel.markerId ?? panel.id)
                  ? dhakaTime(visitTimes.get(panel.markerId ?? panel.id)!, true)
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : undefined
        }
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
        <div
          ref={mapViewport}
          className="crm-map-viewport relative min-h-0 flex-1 [container:crm-map/inline-size]"
        >
          <ClientOnly fallback={<Loading label="Loading map…" className="h-full" />}>
            <Suspense fallback={<Loading label="Loading map…" className="h-full" />}>
              <CrmMap
                ref={attachMap}
                tileUrl={tileUrl}
                attribution={attribution}
                center={center}
                zoom={org?.settings?.map_default_zoom ?? 11}
                leads={mapLeads}
                travel={historyAllowed ? travel : null}
                historyMode={historyAllowed}
                selfEmployeeId={me.id}
                selectedLeadId={panel?.kind === "lead" ? (positionId ?? panel.id) : null}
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
                onLeadClick={(id, marker) => openLead(id, undefined, marker)}
                onTerritoryClick={(id) => setPanel({ kind: "territory", id })}
                onEmployeeClick={(id) => {
                  closeTravelHistory();
                  openEmployee(id);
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

          <div className="map-top-layout pointer-events-none absolute inset-x-3 bottom-20 top-3 z-20 grid grid-cols-[minmax(3.125rem,1fr)_minmax(0,20rem)] grid-rows-[auto_minmax(0,1fr)] gap-2">
            <div className="map-search-row pointer-events-auto relative z-10 col-span-2 col-start-1 row-start-1 flex min-w-0 items-center gap-1.5 sm:col-span-1">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:max-w-sm">
                <MapButton
                  label="Map results"
                  icon={<List />}
                  onClick={() => openWorkspace("results")}
                />
                <MapLeadSearch
                  value={filters.q ?? ""}
                  onChange={(q) => updateFilters({ q })}
                  onSelect={(id) => {
                    focusedSearch.current = null;
                    openLead(id, "search");
                  }}
                  leads={mapLeadRows}
                  categories={categoryMetadata}
                  locations={additionalLocations}
                  isPending={leadsQ.isPending || categoriesQ.isPending}
                  isError={leadsQ.isError || categoriesQ.isError}
                  onRetry={() => {
                    void leadsQ.refetch();
                    void categoriesQ.refetch();
                  }}
                />
                <MapButton
                  label="Add lead"
                  icon={<Plus />}
                  onClick={() => {
                    setCoords(null);
                    setAddOpen(true);
                  }}
                />
              </div>
              {managers.length > 0 && (
                <div
                  aria-label="Managers"
                  className="map-manager-profiles hidden min-w-0 items-center gap-1 map-wide:flex"
                >
                  {managers.map((person) => (
                    <MapProfileButton
                      key={person.id}
                      person={person}
                      active={employees.some((member) => member.id === person.id && !member.stale)}
                      size="size-10"
                      onClick={() => openEmployee(person.id)}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="map-zoom-rail col-start-1 row-start-2 flex min-h-0 min-w-0 flex-col items-start gap-2">
              <div
                className="map-zoom-control pointer-events-auto flex shrink-0 flex-col gap-1.5"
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
                className={cn(
                  "min-h-0 max-w-full flex-1 overflow-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
                  openCategory ? "hidden" : "hidden map-wide:flex",
                )}
              >
                <MapIconRail
                  label="Categories"
                  wrap
                  tooltipSide="right"
                  selected={filters.categories ?? []}
                  items={categoryButtons}
                  onToggle={toggleCompanyCategory}
                />
              </div>
            </div>

            <div
              ref={dashboardFit.dashboard}
              data-compact="false"
              data-density="compact"
              data-task-limit="1"
              className="crm-map-dashboard col-start-2 row-start-2 min-h-0 min-w-0"
            >
              <div
                ref={dashboardFit.content}
                className="map-dashboard-content grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 p-0.5 map-wide:grid-cols-1"
              >
                {me.isAdmin && (
                  <div className="map-sales-row col-span-2 min-w-0 map-wide:col-span-1">
                    <CompanySalesSummary />
                  </div>
                )}
                <div className="map-dashboard-shortcuts flex min-w-0 items-center justify-end gap-1.5 map-wide:contents">
                  <DailyTaskBoard />
                  <MapRecentActivity
                    leads={recentLeadsQ.data?.rows}
                    count={recentLeadsQ.data?.count}
                    mobilePipeline={(close) => (
                      <MapPipeline
                        onLead={(id) => {
                          close();
                          openLead(id, "recent");
                        }}
                      />
                    )}
                    loading={recentLeadsQ.isPending}
                    error={recentLeadsQ.isError}
                    retry={() => void recentLeadsQ.refetch()}
                    onSelect={(id) => {
                      focusedSearch.current = null;
                      openLead(id, "recent");
                    }}
                  />
                  <div className="map-dashboard-pipeline-preview hidden min-w-0 map-wide:block">
                    <MapPipeline onLead={(id) => openLead(id, "recent")} />
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="map-toolbar-dock pointer-events-none absolute z-20 flex">
            <div
              className="map-toolbar-surface pointer-events-auto flex min-w-0 items-center gap-1.5 rounded-lg border bg-card p-1"
              data-testid="map-bottom-toolbar"
            >
              <div
                className="flex shrink-0 items-center gap-1.5"
                role="group"
                aria-label="Map tools and filters"
              >
                <div className="map-controls-trigger shrink-0 map-wide:hidden">
                  <MapButton
                    label={mobileControlsOpen ? "Hide map controls" : "Show map controls"}
                    icon={mobileControlsOpen ? <PanelRightClose /> : <PanelRightOpen />}
                    active={mobileControlsOpen}
                    expanded={mobileControlsOpen}
                    controls={mobileControlsOpen ? mobileControlId : undefined}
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
                  side="top"
                  label="Map tools"
                  icon={<Settings2 />}
                  active={mode === "pick" || cssFull}
                >
                  <div className="grid gap-1 [&>button]:justify-start [&>button]:px-2">
                    <Button variant="ghost" size="sm" onClick={() => setVisitReview(true)}>
                      Review detected visits
                    </Button>
                    {!!managers.length && (
                      <Button variant="ghost" size="sm" onClick={() => setOpenCategory("managers")}>
                        Managers
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => setOpenCategory("employees")}>
                      Employee directory
                    </Button>
                    {managerFilter && (
                      <Button variant="ghost" size="sm" onClick={() => setManagerFilter(null)}>
                        Show all employees
                      </Button>
                    )}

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
                    <Button variant="ghost" size="sm" onClick={() => browseMembers("employees")}>
                      <UserRound /> Browse employee locations
                    </Button>
                    <div className="border-t px-2 pt-2 text-xs text-muted-foreground">
                      Locations: {employeeVisibility} · {employeeLayerSummary}
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => openWorkspace("layers")}>
                      <Layers /> Map layers and style
                    </Button>
                  </div>
                </MapMenu>
              </div>
              <div
                aria-label="Additional map controls"
                className={cn("map-toolbar-overflow hidden items-center gap-2 map-wide:flex")}
              >
                <div className="flex shrink-0 items-center gap-1.5">
                  <MapButton
                    label="My leads"
                    icon={<UserCheck />}
                    active={onlyMyLeads}
                    onClick={() => selectAssignments("ownerIds", onlyMyLeads ? [] : [me.id])}
                  />

                  <MapMenu
                    side="top"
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
                <div className="map-people-wrap flex min-w-0 flex-wrap items-center gap-2">
                  <MapIconRail
                    label="Teams"
                    tooltipSide="top"
                    horizontal
                    items={teamOptions}
                    selected={filters.teamIds ?? []}
                    onToggle={(id) =>
                      selectAssignments("teamIds", toggleChoice(filters.teamIds, id))
                    }
                  />

                  <div
                    aria-label="Admin and employee profiles"
                    className="map-bottom-profiles hidden items-center gap-1 border-l pl-2 map-wide:flex"
                  >
                    {bottomProfileGroups
                      .filter((group) => group.people.length > 0)
                      .map((group) => (
                        <div
                          key={group.label}
                          role="group"
                          aria-label={group.label}
                          className="flex min-w-0 flex-wrap items-center gap-1 [&+div]:border-l [&+div]:pl-1"
                        >
                          {group.people.map((person) => (
                            <MapProfileButton
                              key={person.id}
                              person={person}
                              active={employees.some(
                                (member) => member.id === person.id && !member.stale,
                              )}
                              size="size-10"
                              onClick={() => openEmployee(person.id)}
                            />
                          ))}
                        </div>
                      ))}

                    {managerFilter && (
                      <Button size="sm" variant="ghost" onClick={() => setManagerFilter(null)}>
                        All employees
                      </Button>
                    )}
                  </div>
                  <VehicleMapIcons />
                </div>
              </div>
            </div>
          </div>
          {panel?.kind === "employee" && reporting.has(panel.id) && peopleById.has(panel.id) && (
            <EmployeePanel
              key={panel.id}
              person={peopleById.get(panel.id)!}
              teamName={teamsById.get(peopleById.get(panel.id)?.primary_team_id ?? "")?.name}
              onClose={closePanel}
              loc={employees.find((employee) => employee.id === panel.id)}
              canViewHistory={historyPeople.some((person) => person.id === panel.id)}
              onOpenHistory={() => openTravelHistory(panel.id)}
              onLocate={() => locateEmployee(panel.id, true)}
              reportingManager={peopleById.get(reporting.get(panel.id) ?? "")}
              liveMembers={new Set(employees.filter((p) => !p.stale).map((p) => p.id))}
              reports={scopedProfiles.filter(
                (person) => person.role === "employee" && reporting.get(person.id) === panel.id,
              )}
              onProfile={openEmployee}
              onLead={(id) => openLead(id, "recent")}
              onFilterReports={
                me.isAdmin
                  ? () => {
                      setManagerFilter(panel.id);
                      closePanel();
                    }
                  : undefined
              }
            />
          )}
          {historyEmployee && historyAllowed && (
            <section
              aria-label="Employee travel history"
              className="absolute bottom-14 left-14 right-14 z-30 max-h-[42%] space-y-3 overflow-auto rounded-xl border bg-card p-3 shadow-panel md:right-auto md:w-80"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <RouteIcon className="size-4" /> Travel history
                </h2>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="Close Travel History"
                  onClick={closeTravelHistory}
                >
                  <X />
                </Button>
              </div>
              <label className="block text-xs font-medium">
                Employee
                <select
                  className="mt-1 block h-9 w-full rounded-md border bg-background px-2 text-sm"
                  value={historyEmployee}
                  onChange={(event) => openTravelHistory(event.target.value)}
                >
                  {historyPeople.map((person) => (
                    <option key={person.id} value={person.id}>
                      {personName(person)}
                    </option>
                  ))}
                </select>
              </label>
              <TravelHistory
                key={historyEmployee}
                userId={historyEmployee}
                onShow={setTravel}
                showHeading={false}
              />
            </section>
          )}
          {openCategory && (
            <MapCategoryPanel
              category={openCategory}
              mobile={isMobile}
              members={memberRows}
              tasks={taskRows}
              territories={territoryRows}
              selectedId={selectedId}
              canOpenProfiles={me.isAdmin || me.isManager}
              onSelect={selectRecord}
              onLocateMember={locateEmployee}
              onOpenMemberHistory={openTravelHistory}
              historyMemberIds={historyPeople.map((person) => person.id)}
              onClose={() => setOpenCategory(null)}
              onOpenLead={openLead}
              onOpenTask={setSelectedTask}
              onOpenTerritory={(id) => setPanel({ kind: "territory", id })}
              onToggleTerritory={toggleTerritory}
            />
          )}
          {mode === "browse" && (
            <div className="map-toolbar-status map-counter pointer-events-none absolute inset-x-3 z-20 flex justify-center">
              <div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-lg border bg-card px-2.5 py-1.5 text-xs shadow-sm">
                <span role="status">
                  {leadsQ.isError
                    ? "Map leads unavailable"
                    : leadsQ.isPending ||
                        waitingForSavedFilters ||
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
            <div className="map-toolbar-status absolute left-3 right-3 z-20 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-lg border bg-card px-4 py-2 text-sm shadow-panel">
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

      {!sheetDetails && panelContent && (
        <aside className="w-[min(50vw,680px)] min-w-[460px] max-w-[66vw] shrink-0 resize-x overflow-auto border-l bg-card">
          {panelContent}
        </aside>
      )}
      {sheetDetails && (
        <>
          <Sheet open={!!panelContent} onOpenChange={(o) => !o && closePanel()}>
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

      <Sheet open={visitReview} onOpenChange={setVisitReview}>
        <SheetContent side="bottom" className="max-h-[85dvh] overflow-y-auto">
          <SheetTitle>Detected customer visits</SheetTitle>
          <SheetDescription>Review your GPS suggestions before recording a visit.</SheetDescription>
          {visitReview && <CustomerVisits canRecord />}
        </SheetContent>
      </Sheet>
      <Sheet open={mobileControlsOpen} onOpenChange={setMobileControlsOpen}>
        <SheetContent
          id={mobileControlId}
          side="bottom"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!workspaceOpen && !addOpen && !panel) {
              mapViewport.current
                ?.querySelector<HTMLButtonElement>(".map-controls-trigger button")
                ?.focus();
            }
          }}
          className="map-mobile-controls flex max-h-[min(82dvh,40rem)] flex-col gap-0 overflow-hidden rounded-t-xl bg-card p-0 map-wide:hidden"
        >
          <div className="shrink-0 border-b px-4 py-3 pr-12">
            <SheetTitle>Map controls</SheetTitle>
            <SheetDescription className="sr-only">
              Filter the map by company category, team or employee.
            </SheetDescription>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3">
            <section aria-labelledby={`${mobileControlId}-filters`}>
              <h3 id={`${mobileControlId}-filters`} className="mb-2 text-sm font-medium">
                Map filters
              </h3>
              <div className="grid grid-cols-2 gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setMobileControlsOpen(false);
                    setVisitReview(true);
                  }}
                >
                  Detected visits
                </Button>
                {!!managers.length && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setMobileControlsOpen(false);
                      browseMembers("managers");
                    }}
                  >
                    Managers
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setMobileControlsOpen(false);
                    browseMembers("employees");
                  }}
                >
                  Employee directory
                </Button>
                {managerFilter && (
                  <Button variant="outline" onClick={() => setManagerFilter(null)}>
                    All employees
                  </Button>
                )}
                <Button
                  variant={onlyMyLeads ? "secondary" : "outline"}
                  aria-pressed={onlyMyLeads}
                  className="min-h-11 min-w-0 justify-start px-2 text-xs"
                  onClick={() => selectAssignments("ownerIds", onlyMyLeads ? [] : [me.id])}
                >
                  <UserCheck /> My leads
                </Button>

                <Button
                  variant="outline"
                  className="min-h-11 min-w-0 justify-start px-2 text-xs"
                  onClick={() => openWorkspace("filters")}
                >
                  <SlidersHorizontal /> Advanced filters
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 min-w-0 justify-start px-2 text-xs"
                  onClick={() => openWorkspace("layers")}
                >
                  <Layers /> Map layers and style
                </Button>
              </div>
              <details className="group mt-2 rounded-lg border px-3">
                <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-xs font-medium">
                  <ListFilter className="size-4" /> Business filters
                  <ChevronDown
                    aria-hidden="true"
                    className="ml-auto size-4 text-muted-foreground group-open:rotate-180"
                  />
                </summary>
                <div className="pb-2">
                  <BusinessSwitches filters={filters} update={updateFilters} />
                  <div className="mt-2 border-t pt-2">
                    <BusinessRanges filters={filters} update={updateFilters} includeStatuses />
                  </div>
                </div>
              </details>
            </section>
            <MapFilterGrid
              label="Company categories"
              items={categoryButtons}
              selected={filters.categories ?? []}
              onToggle={toggleCompanyCategory}
            />
            <MapFilterGrid
              label="Teams"
              items={teamOptions}
              selected={filters.teamIds ?? []}
              onToggle={(id) => selectAssignments("teamIds", toggleChoice(filters.teamIds, id))}
            />
            <MapFilterGrid
              label="Employees"
              items={employeeOptions}
              selected={filters.ownerIds ?? []}
              onToggle={(id) => selectAssignments("ownerIds", toggleChoice(filters.ownerIds, id))}
            />
            <VehicleMapIcons mobile />
          </div>
          <div className="shrink-0 border-t px-4 pt-2 pb-[max(.625rem,env(safe-area-inset-bottom))]">
            <Button className="min-h-11 w-full" onClick={() => setMobileControlsOpen(false)}>
              Done
            </Button>
          </div>
        </SheetContent>
      </Sheet>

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
          focusedSearch.current = position ? id : null;
          openLead(id, "recent");
        }}
      />
      <TaskDialog
        open={!!selectedTask}
        task={(taskQ.data ?? []).find((t) => t.id === selectedTask) ?? null}
        customerName={linkedCustomerName(
          (taskQ.data ?? []).find((t) => t.id === selectedTask)?.lead,
        )}
        onOpenChange={(open) => {
          if (!open) setSelectedTask(null);
        }}
      />
    </div>
  );
}

function MapProfileButton({
  person,
  active,
  size,
  onClick,
}: {
  person: Person;
  active: boolean;
  size: string;
  onClick: () => void;
}) {
  const name = personName(person);
  return (
    <button
      type="button"
      title={name}
      aria-label={name}
      onClick={onClick}
      className="map-person grid min-w-0 justify-items-center gap-0.5 rounded-md px-1 py-0.5 text-center hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="relative">
        <PersonAvatar person={person} className={size} />
        {active && (
          <span
            aria-label="Sharing current location"
            className="absolute bottom-0 right-0 size-2.5 rounded-full border border-card bg-success"
          />
        )}
      </span>
      <span className="block max-w-full truncate rounded bg-card px-1 text-xs leading-4 text-card-foreground">
        {mapGivenName(person)}
      </span>
    </button>
  );
}

function EmployeePanel({
  person,
  teamName,
  onClose,
  loc,
  canViewHistory,
  onOpenHistory,
  onLocate,
  liveMembers,
  reportingManager,
  reports,
  onProfile,
  onLead,
  onFilterReports,
}: {
  person: Person;
  teamName?: string | undefined;
  onClose: () => void;
  loc: MapEmployee | undefined;
  canViewHistory: boolean;
  onOpenHistory: () => void;
  onLocate: () => void;
  liveMembers: Set<string>;
  reportingManager: Person | undefined;
  reports: Person[];
  onProfile: (id: string) => void;
  onLead: (id: string) => void;
  onFilterReports: (() => void) | undefined;
}) {
  const { data: schedule } = useTrackingSettings();
  const me = useMe();
  const today = useQuery({
    queryKey: ["locations", "today", me.id, person.id],
    enabled: person.location_sharing && !!schedule && inTrackingHours(schedule),
    queryFn: () =>
      crmRpc<{ motion: string | null; diagnostic: string | null }>("crm_employee_location_today", {
        _employee: person.id,
      }),
  });
  const diagnostic = today.data?.diagnostic;
  const permissionDenied = diagnostic === "permission_denied";
  const gpsUnavailable = diagnostic === "gps_unavailable" || diagnostic === "invalid_reading";
  const live = !!loc && !loc.stale && !permissionDenied && !gpsUnavailable;
  const status = !person.location_sharing
    ? "Sharing disabled"
    : schedule && !inTrackingHours(schedule)
      ? "Outside working hours"
      : permissionDenied
        ? "Location permission denied"
        : gpsUnavailable
          ? "GPS unavailable"
          : live
            ? "Live · Sharing location"
            : loc
              ? "Stale · Last known location"
              : "No recent location · May be offline";
  const motion = live ? today.data?.motion : null;

  return (
    <section
      aria-label="Employee location details"
      className="map-person-panel absolute z-30 space-y-4 overflow-y-auto overscroll-contain rounded-xl border bg-card p-4 shadow-panel [overflow-wrap:anywhere]"
    >
      <div className="flex items-start gap-2">
        <PersonAvatar person={person} className="size-14 shrink-0" />
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-lg font-medium">{personName(person)}</h2>
          <p className="break-words text-xs text-muted-foreground">
            {person.role ?? "Member"} · {teamName ?? "No team"}
          </p>
          {reportingManager && (
            <p className="text-xs text-muted-foreground">
              Reports to {personName(reportingManager)}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          onClick={onClose}
          aria-label="Close employee location"
        >
          <X />
        </Button>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            live ? "bg-emerald-500" : "bg-muted-foreground/50",
          )}
        />
        {status}
      </p>
      {loc && (
        <dl className="[&>div]:grid-cols-[5.5rem_minmax(0,1fr)] [&>div]:gap-1 [&>div]:py-1 [&>div]:text-xs">
          <KV label="Last update">
            <time dateTime={loc.recordedAt} title="Bangladesh time">
              {dhakaTime(loc.recordedAt, true)}
            </time>
            {" · "}
            <TimeAgo date={loc.recordedAt} />
          </KV>
          <KV label="GPS accuracy">
            {loc.accuracy != null ? `±${Math.round(loc.accuracy)} m` : "Unavailable"}
          </KV>
          {motion === "stationary" && <KV label="Movement">Stationary</KV>}
          {motion === "possibly_moving" && <KV label="Movement">Possibly moving</KV>}
        </dl>
      )}
      {(me.isAdmin || me.isManager) && (
        <Button asChild variant="link" size="sm">
          <Link to="/employees/$userId" params={{ userId: person.id }}>
            Open full profile
          </Link>
        </Button>
      )}
      {person.role === "employee" && <ReportingManager employee={person.id} />}
      {loc && (
        <Button variant="outline" size="sm" onClick={onLocate}>
          View on Map
        </Button>
      )}
      {person.role === "manager" && reports.length > 0 && (
        <div className="space-y-1 border-t pt-2">
          <h3 className="text-sm font-medium">Team Members</h3>

          <div className="flex flex-wrap">
            {reports.map((report) => (
              <button
                type="button"
                key={report.id}
                className="flex w-full items-center gap-3 rounded-md p-2 text-left hover:bg-accent"
                onClick={() => onProfile(report.id)}
              >
                <PersonAvatar person={report} className="size-10 shrink-0" />
                <span className="min-w-0 text-sm">
                  {personName(report)}
                  <span className="block text-xs text-muted-foreground">
                    Employee ·{" "}
                    {liveMembers.has(report.id)
                      ? "Live"
                      : report.location_sharing
                        ? "No live location"
                        : "Sharing disabled"}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {reports.length > 0 && onFilterReports && (
            <Button variant="outline" size="sm" onClick={onFilterReports}>
              Show reporting employees
            </Button>
          )}
          {reports.length > 0 && (
            <ReportingTeamActivity
              manager={person.id}
              names={new Map(reports.map((person) => [person.id, personName(person)]))}
            />
          )}
        </div>
      )}
      {canViewHistory && (
        <Button variant="outline" size="sm" className="w-full" onClick={onOpenHistory}>
          <RouteIcon /> View Travel History
        </Button>
      )}
      <MemberMapActivity employee={person.id} onLead={onLead} />
    </section>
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
