import type { MapLayers } from "@/components/map/types";
export const DEFAULT_MAP_LAYERS: MapLayers = {
  leads: true,
  territories: true,
  employees: false,
  managers: false,
  tasks: false,
  activities: false,
};
export function isMemberLayerVisible(role: string, layers: MapLayers) {
  return role === "manager" ? !!layers.managers : layers.employees;
}
