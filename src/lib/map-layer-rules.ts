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
/** Toolbar priorities replace one another; clicking the same priority clears it. */
export function toggleMapPriority(key: keyof MapPriorityFilters, filters: MapPriorityFilters) {
  return { high: key === "high" && !filters.high, medium: key === "medium" && !filters.medium };
}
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

/** Toolbar categories that open a record panel; each maps to the layer of the same name. */
export type MapCategory = "employees" | "managers" | "siteVisits" | "territories" | "tasks";

/**
 * Toolbar click on a category: an inactive layer turns on and opens its panel; an active layer
 * whose panel is closed just reopens the panel; clicking it again while its panel is open turns
 * the layer off and closes the panel. Other layers and filters are never touched.
 */
export function toggleMapCategory(
  key: MapCategory,
  layers: MapLayers,
  openCategory: MapCategory | null,
): { layers: MapLayers; openCategory: MapCategory | null } {
  const active = !!layers[key];
  if (active && openCategory === key)
    return { layers: { ...layers, [key]: false }, openCategory: null };
  return { layers: { ...layers, [key]: true }, openCategory: key };
}
