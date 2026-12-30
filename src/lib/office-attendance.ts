import { queryOptions } from "@tanstack/react-query";
import { crmRpc, crmTable, type TrackingSettings, dhakaDate } from "@/lib/customer-workflows";

export type OfficeSettings = {
  territory_id: string | null;
  enabled: boolean;
  auto_in: boolean;
  auto_out: boolean;
  manual_enabled: boolean;
  grace_minutes: number;
  accuracy_m: number;
  entry_seconds: number;
  exit_seconds: number;
  early_minutes: number;
  late_minutes: number;
  holidays: string[];
};
export const officeDefaults: OfficeSettings = {
  territory_id: null,
  enabled: false,
  auto_in: true,
  auto_out: true,
  manual_enabled: true,
  grace_minutes: 10,
  accuracy_m: 50,
  entry_seconds: 120,
  exit_seconds: 120,
  early_minutes: 0,
  late_minutes: 0,
  holidays: [],
};
export const manualReasons = [
  "Customer visit",
  "Client meeting",
  "Project site visit",
  "Official fieldwork",
  "Working remotely",
  "Travel for company work",
  "GPS unavailable",
  "Internet unavailable",
  "Other",
] as const;
export type AttendanceSession = {
  id: string;
  user_id: string;
  team_id: string | null;
  attendance_date: string;
  checked_in_at: string;
  checked_out_at: string | null;
  classification: string | null;
  check_in_source: string;
  check_out_source: string | null;
  check_in_reason: string | null;
  check_out_reason: string | null;
  check_in_notes: string | null;
  check_out_notes: string | null;
  correction_count: number;
};
export type AttendancePerson = {
  user_id: string;
  name: string;
  role: string;
  eligible: boolean;
  team_id: string | null;
  session: AttendanceSession | null;
  classification: string;
  state: string;
  presence: "inside" | "outside" | "unavailable" | "disabled";
};
export type AttendanceOverview = {
  day: string;
  today: string;
  working: boolean;
  close_at: string | null;
  rows: AttendancePerson[];
};
export const officeSettingsOptions = (org: string) =>
  queryOptions({
    queryKey: ["office-attendance-settings", org],
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await crmTable("crm_office_attendance_settings")
        .select("*")
        .eq("organization_id", org)
        .abortSignal(signal)
        .maybeSingle();
      if (error) throw error;
      return (data ?? officeDefaults) as OfficeSettings;
    },
  });
export const attendanceOverviewOptions = (org: string, user: string, day: string) =>
  queryOptions({
    queryKey: ["attendance", "overview", org, user, day],
    refetchInterval: 30_000,
    queryFn: ({ signal }) =>
      crmRpc<AttendanceOverview>("crm_attendance_overview", { _day: day }, signal),
  });
export function mapGivenName(person: {
  full_name?: string | null;
  preferred_display_name?: string | null;
  email?: string | null;
}) {
  const preferred = person.preferred_display_name?.trim();
  if (preferred) return preferred;
  const parts = person.full_name?.trim().split(/\s+/).filter(Boolean) ?? [];
  while (parts.length > 1 && /^(md\.?|mohammed|mohammad|muhammad|mohd\.?)$/i.test(parts[0]!))
    parts.shift();
  return parts[0] || person.email?.split("@")[0] || "Member";
}
export function dateOffset(day: string, offset: number) {
  const x = new Date(day + "T00:00:00Z");
  x.setUTCDate(x.getUTCDate() + offset);
  return x.toISOString().slice(0, 10);
}
export function attendanceShiftDate(
  schedule?: TrackingSettings | null,
  now = new Date(),
  office?: OfficeSettings | null,
) {
  const day = dhakaDate(now);
  if (!schedule) return day;
  const timestamp = now.getTime();
  const overnight = schedule.starts_at > schedule.ends_at;
  if (office?.enabled && office.territory_id) {
    for (const offset of [1, 0, -1]) {
      const shiftDay = dateOffset(day, offset);
      if (
        !schedule.working_days.includes(new Date(shiftDay + "T00:00:00Z").getUTCDay()) ||
        office.holidays.includes(shiftDay)
      )
        continue;
      const opens = Date.parse(shiftDay + "T" + schedule.starts_at + "+06:00");
      const closes = Date.parse(
        dateOffset(shiftDay, overnight ? 1 : 0) + "T" + schedule.ends_at + "+06:00",
      );
      if (
        timestamp >= opens - office.early_minutes * 60000 &&
        timestamp < closes + office.late_minutes * 60000
      )
        return shiftDay;
    }
  }
  const close = Date.parse(day + "T" + schedule.ends_at + "+06:00");
  return overnight && timestamp < close ? dateOffset(day, -1) : day;
}
export function elapsedAttendance(row: AttendanceSession, now = Date.now(), activeDay = true) {
  if (!row.checked_out_at && !activeDay) return "—";
  const minutes = Math.max(
    0,
    Math.floor(
      ((row.checked_out_at ? Date.parse(row.checked_out_at) : now) -
        Date.parse(row.checked_in_at)) /
        60000,
    ),
  );
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
export function attendanceStateLabel(row: AttendancePerson) {
  if (row.state === "missing_checkout") return "Missing checkout";
  if (row.state === "awaiting_manual_checkout") return "Awaiting manual checkout";
  if (row.state === "checked_out") return "Checked out";
  if (row.state === "checked_in")
    return row.presence === "outside" ? "Outside office — still checked in" : "Checked in";
  return "Not checked in";
}
export const presenceLabel = {
  inside: "Inside office",
  outside: "Outside office",
  unavailable: "Location unavailable",
  disabled: "Location sharing disabled",
};
export function sourceLabel(source: string | null | undefined) {
  return source === "gps"
    ? "Automatic GPS"
    : source === "manual"
      ? "Manual"
      : source === "correction"
        ? "Administrative correction"
        : source === "legacy"
          ? "Legacy record"
          : "—";
}
