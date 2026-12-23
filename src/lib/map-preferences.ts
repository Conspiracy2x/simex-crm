import type { DailyTaskScope } from "@/lib/daily-task-progress";
import type { MapLayers } from "@/components/map/types";
import type { MapLeadFilters } from "@/lib/map-lead-filters";
import { DEFAULT_MAP_LAYERS } from "@/lib/map-layer-rules";

export type MapStyle = "org" | "hot";
export type MapPreferences = {
  layers: MapLayers;
  style: MapStyle;
  filtersOpen: boolean;
  taskScope?: DailyTaskScope;
  mobileControlsOpen: boolean;
  filters: Pick<MapLeadFilters, "categories" | "teamIds" | "ownerIds">;
};

export const DEFAULT_MAP_PREFERENCES: MapPreferences = {
  layers: { ...DEFAULT_MAP_LAYERS, employees: true, managers: true },
  style: "org",
  filtersOpen: false,
  mobileControlsOpen: false,
  filters: {},
};

type PreferenceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function mapPreferenceKey(organizationId: string, userId: string) {
  return `simex.crm.map:${organizationId}:${userId}`;
}

function record(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter((id): id is string => typeof id === "string" && /^[a-z\d_-]{1,80}$/i.test(id)),
    ),
  ];
}

export function readMapPreferences(storage: PreferenceStorage, key: string): MapPreferences {
  try {
    const saved = record(JSON.parse(storage.getItem(key) ?? "null") as unknown);
    if (saved["version"] !== 1) return DEFAULT_MAP_PREFERENCES;
    const layers = { ...DEFAULT_MAP_PREFERENCES.layers };
    const savedLayers = record(saved["layers"]);
    for (const key of Object.keys(layers) as (keyof MapLayers)[]) {
      const value = savedLayers[key];
      if (typeof value === "boolean") layers[key] = value;
    }
    const filters = record(saved["filters"]);
    return {
      layers,
      style: saved["style"] === "hot" ? "hot" : "org",
      filtersOpen: saved["filtersOpen"] === true,
      ...(saved["taskScope"] === "managed" ? { taskScope: "managed" as const } : {}),
      mobileControlsOpen: saved["mobileControlsOpen"] === true,
      filters: {
        categories: ids(filters["categories"]),
        teamIds: ids(filters["teamIds"]),
        ownerIds: ids(filters["ownerIds"]),
      },
    };
  } catch {
    return DEFAULT_MAP_PREFERENCES;
  }
}

export function saveMapPreferences(
  storage: PreferenceStorage,
  key: string,
  preferences: MapPreferences,
) {
  const { layers, style, filtersOpen, mobileControlsOpen, filters, taskScope } = preferences;
  const { categories, teamIds, ownerIds } = filters;
  const saved = {
    version: 1,
    layers,
    style,
    filtersOpen,
    ...(taskScope === "managed" ? { taskScope } : {}),
    mobileControlsOpen,
    filters: {
      categories: ids(categories),
      teamIds: ids(teamIds),
      ownerIds: ids(ownerIds),
    },
  };
  try {
    const isDefault =
      !filtersOpen &&
      taskScope !== "managed" &&
      !mobileControlsOpen &&
      style === DEFAULT_MAP_PREFERENCES.style &&
      !Object.values(saved.filters).some((ids) => ids.length) &&
      Object.entries(DEFAULT_MAP_PREFERENCES.layers).every(
        ([key, value]) => layers[key as keyof MapLayers] === value,
      );
    const previous = storage.getItem(key);
    if (isDefault) {
      if (previous !== null) storage.removeItem(key);
    } else {
      const next = JSON.stringify(saved);
      if (previous !== next) storage.setItem(key, next);
    }
  } catch {
    // Private browser settings may disable persistent storage; the current map still works.
  }
}

export function scopeMapFilters(
  filters: MapLeadFilters,
  allowed: {
    categories: ReadonlySet<string>;
    ownerIds: ReadonlySet<string>;
    teamIds: ReadonlySet<string>;
  },
): MapLeadFilters {
  return {
    ...filters,
    categories: filters.categories?.filter((id) => allowed.categories.has(id)),
    ownerIds: filters.ownerIds?.filter((id) => allowed.ownerIds.has(id)),
    teamIds: filters.teamIds?.filter((id) => allowed.teamIds.has(id)),
  };
}
