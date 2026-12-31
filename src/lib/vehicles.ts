import { queryOptions } from "@tanstack/react-query";
import { crmRpc } from "@/lib/customer-workflows";

export type FleetBooking = {
  id: string;
  vehicle_id: string;
  vehicle_name: string;
  holder_id?: string;
  holder_name: string;
  starts_at: string;
  ends_at: string;
  actual_start?: string;
  actual_end?: string;
  status: string;
  can_manage: boolean;
  purpose?: string;
  driver_name?: string;
  driver_id?: string;
  remarks?: string;
  passengers?: number;
  original_end?: string;
  buffer_minutes?: number;
  grace_minutes?: number;
  destinations?: { destination: string }[];
  tasks?: { id: string; title: string; due_at: string }[];
};
export type FleetVehicle = {
  id: string;
  name: string;
  registration: string;
  manufacturer: string;
  model: string;
  vehicle_type: string;
  capacity: number;
  driver_id: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  status: string;
  buffer_minutes: number;
  grace_minutes: number;
  current_booking: FleetBooking | null;
  next_booking: FleetBooking | null;
  next_available: string | null;
};
export const fleetStates: Record<string, string> = {
  available: "Available",
  reserved: "Reserved",
  in_use: "In use",
  overdue: "Overdue",
  unavailable: "Unavailable",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};
export const fleetColours: Record<string, string> = {
  available: "bg-emerald-500",
  reserved: "bg-amber-500",
  in_use: "bg-blue-500",
  overdue: "bg-red-500",
  unavailable: "bg-slate-400",
  completed: "bg-emerald-600",
  cancelled: "bg-slate-400",
  no_show: "bg-orange-500",
};
export const vehiclePurposes = [
  "Customer visit",
  "Sales discussion",
  "Business meeting",
  "Site inspection",
  "Site measurement",
  "Project inspection",
  "Project discussion",
  "Material inspection",
  "Supplier visit",
  "Factory visit",
  "Warehouse visit",
  "Delivery coordination",
  "Tender submission",
  "Document submission",
  "Bank visit",
  "Government office visit",
  "Airport pickup",
  "Airport drop-off",
  "Employee transportation",
  "Official company work",
  "Other",
];
export const cancellationReasons = [
  "Visit cancelled",
  "Schedule changed",
  "Vehicle no longer required",
  "Customer unavailable",
  "Alternative transportation arranged",
  "Other",
];
export const fleetDate = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
export const fleetTime = (value: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));
export const fleetDateTime = (value: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));
export function shiftFleetDate(date: string, days: number) {
  const d = new Date(date + "T12:00:00+06:00");
  d.setUTCDate(d.getUTCDate() + days);
  return fleetDate(d);
}
export function fleetPeriod(
  kind: string,
  date: string,
  start: string,
  endDate: string,
  end: string,
) {
  return {
    starts_at: date + "T" + (kind === "full_day" ? "00:00" : start) + ":00+06:00",
    ends_at:
      (kind === "full_day" ? shiftFleetDate(date, 1) : kind === "hourly" ? date : endDate) +
      "T" +
      (kind === "full_day" ? "00:00" : end) +
      ":00+06:00",
  };
}
export const fleetAvailabilityOptions = queryOptions({
  queryKey: ["fleet", "availability"],
  queryFn: () => crmRpc<FleetVehicle[]>("crm_vehicle_availability"),
  refetchInterval: 15000,
  staleTime: 5000,
});
export function fleetCalendarOptions(from: string, to: string) {
  return queryOptions({
    queryKey: ["fleet", "calendar", from, to],
    queryFn: () =>
      crmRpc<FleetBooking[]>("crm_vehicle_calendar", {
        _from: from + "T00:00:00+06:00",
        _to: to + "T00:00:00+06:00",
      }),
    refetchInterval: 15000,
  });
}
export const fleetTodayOptions = () =>
  fleetCalendarOptions(fleetDate(), shiftFleetDate(fleetDate(), 1));
