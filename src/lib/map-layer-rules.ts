import type { MapLayers } from "@/components/map/types";
export const DEFAULT_MAP_LAYERS: MapLayers = {
  leads: true,
  territories: true,
  employees: false,
  managers: false,
  tasks: false,
  siteVisits: false,
  activities: false,
};
export function isMemberLayerVisible(role: string, layers: MapLayers) {
  return role === "manager" ? !!layers.managers : layers.employees;
}

export type MapPriorityFilters = { high: boolean; medium: boolean };
export const DEFAULT_PRIORITY_FILTERS: MapPriorityFilters = { high: false, medium: false };
// The existing CRM stores Medium priority as "normal"; never rewrite stored priorities.
export function matchesMapPriority(priority: string, filters: MapPriorityFilters) {
  return (
    (!filters.high && !filters.medium) ||
    (filters.high && priority === "high") ||
    (filters.medium && priority === "normal")
  );
}
export function isTaskLayerVisible(kind: string, layers: MapLayers) {
  return kind === "site_visit" ? !!layers.siteVisits : !!layers.tasks;
}
