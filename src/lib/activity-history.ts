export type HistoryFilters = { from: string; to: string; employee: string };
export const emptyHistoryFilters: HistoryFilters = { from: "", to: "", employee: "" };

// Interpret date-only history filters in the business timezone, not the browser timezone.
export function historyDateBounds(from: string, to: string) {
  return {
    start: from ? new Date(from + "T00:00:00+06:00").toISOString() : null,
    end: to ? new Date(Date.parse(to + "T00:00:00+06:00") + 86_400_000).toISOString() : null,
    invalid: Boolean(from && to && from > to),
  };
}

export function visitDuration(arrived: string, departed: string | null) {
  if (!departed) return "Not recorded";
  const minutes = Math.round((Date.parse(departed) - Date.parse(arrived)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 0) return "Not recorded";
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes} min`;
}
