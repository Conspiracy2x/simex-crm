import type { Lead, LeadFilters, MapLeadRow } from "@/hooks/use-leads";
import { categoryKey } from "./company-categories";

export const PROGRESS_RANGES = ["0–25", "26–50", "51–75", "76–99", "100"] as const;
export const FOLLOW_UP_WINDOWS = ["Overdue", "Due today", "Upcoming"] as const;

export type MapLeadFilters = Omit<LeadFilters, "teamId" | "ownerId"> & {
  teamIds?: string[] | undefined;
  ownerIds?: string[] | undefined;
  categories?: string[] | undefined;
  recent?: boolean;
  progress?: (typeof PROGRESS_RANGES)[number][];
  minValue?: string;
  maxValue?: string;
  followUps?: (typeof FOLLOW_UP_WINDOWS)[number][];
};

export function toggleChoice<T>(list: T[] = [], item: T) {
  return list.includes(item) ? list.filter((value) => value !== item) : [...list, item];
}

export function hasMapPosition(lead: Pick<Lead, "latitude" | "longitude">): lead is {
  latitude: number;
  longitude: number;
} {
  return (
    lead.latitude != null &&
    Number.isFinite(lead.latitude) &&
    Math.abs(lead.latitude) <= 90 &&
    lead.longitude != null &&
    Number.isFinite(lead.longitude) &&
    Math.abs(lead.longitude) <= 180
  );
}

function dhakaDate(timestamp: number) {
  // Bangladesh uses UTC+06:00 year round.
  return new Date(timestamp + 6 * 3_600_000).toISOString().slice(0, 10);
}

function followUpWindow(timestamp: string, now: number, today: string) {
  const time = Date.parse(timestamp);
  if (!Number.isFinite(time)) return undefined;
  if (time < now) return "Overdue";
  return dhakaDate(time) === today ? "Due today" : "Upcoming";
}

function progressRange(progress: number): (typeof PROGRESS_RANGES)[number] {
  if (progress === 100) return "100";
  if (progress > 75) return "76–99";
  if (progress > 50) return "51–75";
  return progress > 25 ? "26–50" : "0–25";
}

export function activeLock(lead: Pick<Lead, "status" | "locked_in_value">) {
  return lead.status !== "lost" && lead.locked_in_value != null;
}

export function mapLeadPredicate(
  filters: MapLeadFilters,
  now: number,
  followUpTasks: ReadonlyMap<string, string[]>,
  ignoreGroup?: "categories" | "teamIds" | "ownerIds",
) {
  const query = filters.q?.trim().toLowerCase();
  const company = filters.company?.trim().toLowerCase();
  const phone = filters.phone?.trim().toLowerCase();
  const today = dhakaDate(now);
  const min = filters.minValue ? Number(filters.minValue) : null;
  const max = filters.maxValue ? Number(filters.maxValue) : null;
  return (
    lead: Omit<MapLeadRow, "company_category_id" | "secured_value_text"> &
      Pick<Lead, "company_category_id">,
  ) => {
    if (lead.deleted_at) return false;
    if (
      ignoreGroup !== "categories" &&
      filters.categories?.length &&
      !filters.categories.includes(categoryKey(lead.company_category_id))
    )
      return false;
    if (
      query &&
      ![
        lead.name,
        lead.company_name,
        lead.phone,
        lead.address,
        lead.contact_person,
        lead.email,
      ].some((value) => value?.toLowerCase().includes(query))
    )
      return false;
    if (company && !lead.company_name?.toLowerCase().includes(company)) return false;
    if (phone && !lead.phone?.toLowerCase().includes(phone)) return false;
    if (filters.statuses?.length && !filters.statuses.includes(lead.status)) return false;
    if (filters.priorities?.length && !filters.priorities.includes(lead.priority)) return false;
    if (
      ignoreGroup !== "teamIds" &&
      filters.teamIds?.length &&
      !filters.teamIds.includes(lead.team_id ?? "")
    )
      return false;
    if (
      ignoreGroup !== "ownerIds" &&
      filters.ownerIds?.length &&
      !filters.ownerIds.includes(lead.owner_id ?? "")
    )
      return false;
    if (filters.territoryId && filters.territoryId !== lead.territory_id) return false;
    if (filters.unassigned && (lead.owner_id || lead.team_id)) return false;
    if (filters.lockIn && (filters.lockIn === "locked") !== activeLock(lead)) return false;
    if (filters.progress?.length && !filters.progress.includes(progressRange(lead.progress)))
      return false;
    if (min != null || max != null) {
      const value = lead.estimated_value;
      if (
        value == null ||
        !Number.isFinite(value) ||
        (min != null && value < min) ||
        (max != null && value > max)
      )
        return false;
    }
    if (filters.createdFrom || filters.createdTo || filters.recent) {
      const created = Date.parse(lead.created_at);
      if (!Number.isFinite(created)) return false;
      const day = dhakaDate(created);
      if (filters.createdFrom && day < filters.createdFrom) return false;
      if (filters.createdTo && day > filters.createdTo) return false;
      if (filters.recent && (created < now - 7 * 86_400_000 || created > now)) return false;
    }
    if (filters.followUps?.length) {
      const { followUps } = filters;
      const dates = followUpTasks.get(lead.id) ?? [];
      if (
        ![lead.next_follow_up_at, ...dates].some((date) => {
          const window = date ? followUpWindow(date, now, today) : undefined;
          return window && followUps.includes(window);
        })
      )
        return false;
    }
    return true;
  };
}
