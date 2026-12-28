// Browser-safe shared types for the map (no Leaflet imports here).
import type { MapTravel } from "@/components/crm/travel-history";
import type { LeadPriority, LeadStatus } from "@/lib/crm";

export type MapLead = {
  id: string;
  customerId?: string;
  name: string;
  lat: number;
  lng: number;
  status: LeadStatus;
  priority: LeadPriority;
  visitAt?: string | undefined;
  category?: string | undefined;
  lastVisit?: string | undefined;
};
export type MapTerritory = {
  id: string;
  name: string;
  color: string;
  geojson: unknown;
  status: string;
};
export type MapEmployee = {
  id: string;
  name: string;
  initials: string;
  avatarUrl?: string | null;
  lat: number;
  lng: number;
  stale: boolean;
  accuracy: number | null;
  recordedAt: string;
  role?: string;
  zone?: "inside" | "outside" | "none";
};
export type MapActivity = {
  id: string;
  lat: number;
  lng: number;
  label: string;
  leadId: string;
  kind?: "task" | "activity" | "site_visit";
};
export type MapLayers = {
  leads: boolean;
  employees: boolean;
  territories: boolean;
  activities: boolean;
  managers?: boolean;
  tasks?: boolean;
  siteVisits?: boolean;
};
export type MapMode = "browse" | "pick" | "draw" | "edit";

export type CrmMapHandle = {
  flyTo: (lat: number, lng: number, zoom?: number) => void;
  centerOnLead: (lat: number, lng: number, markerId: string | null) => void;
  centerOnEmployee: (employeeId: string) => void;
  fitLeads: () => void;
  locate: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  invalidate: () => void;
  getEditGeojson: () => unknown | null;
  finishDraw: () => void;
  undoPoint: () => void;
  fitGeojson: (geojson: unknown) => void;
};

export type CrmMapProps = {
  tileUrl: string;
  attribution: string;
  center: [number, number];
  zoom: number;
  leads: MapLead[];
  travel?: MapTravel | null;
  historyMode?: boolean;
  selfEmployeeId?: string;
  selectedLeadId?: string | null;
  territories: MapTerritory[];
  highlightedTerritoryId?: string | null;
  selectedEmployeeId?: string | null;
  selectedTaskId?: string | null;
  employees: MapEmployee[];
  activities: MapActivity[];
  tasks?: MapActivity[];
  layers: MapLayers;
  mode: MapMode;
  editGeojson?: unknown;
  editColor?: string;
  onLeadClick?: (id: string, markerId?: string) => void;
  onTerritoryClick?: (id: string) => void;
  onEmployeeClick?: (id: string) => void;
  onTaskClick?: (id: string) => void;
  onPick?: (lat: number, lng: number) => void;
  onDrawn?: (geojson: unknown) => void;
  /** Number of corners placed in the polygon currently being drawn. */
  onDrawProgress?: (points: number) => void;
  onLocated?: (lat: number, lng: number) => void;
  onLocateError?: (msg: string) => void;
};
