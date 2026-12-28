import { supabase } from "@/integrations/supabase/client";
import type { SupabaseClient } from "@supabase/supabase-js";

// The feature migration introduces these RPCs and relations ahead of the next generated schema.
const workflowClient = supabase as unknown as SupabaseClient;
export const crmTable = (name: string) => workflowClient.from(name);

export async function crmRpc<T = void>(
  name: string,
  args?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const request = workflowClient.rpc(name, args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message);
  return data as T;
}

export type TrackingSettings = {
  working_days: number[];
  starts_at: string;
  ends_at: string;
  moving_seconds: number;
  stationary_seconds: number;
  idle_seconds: number;
  stop_minutes: number;
  customer_radius_m: number;
};
export type Point = {
  latitude: number;
  longitude: number;
  recorded_at: string;
  accuracy_m: number | null;
  tracking_gap_before?: boolean;
};
export type CustomerLocation = {
  id: string;
  lead_id: string;
  name: string;
  kind: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  notes: string | null;
  is_primary: boolean;
  visit_radius_m?: number | null;
  visit_dwell_minutes?: number | null;
  active: boolean;
};
export type CustomerVisit = {
  id: string;
  lead_id: string;
  location_id: string | null;
  employee_id: string;
  arrived_at: string;
  departed_at: string | null;
  purpose: string | null;
  meeting_notes: string | null;
  outcome: string | null;
  follow_up_at: string | null;
  source: "manual" | "gps";
  status: "suggested" | "confirmed" | "dismissed";
  possible_location_count: number | null;
  historical_reason: string | null;
  next_action?: string | null;
  task_id?: string | null;
};
export type ProductCategory = {
  id: string;
  name: string;
  specification_keys: string[];
  units: string[];
  description: string | null;
  icon: string | null;
  display_order: number;
  active: boolean;
};
export type Product = {
  id: string;
  category_id: string;
  code: string;
  name: string;
  description: string | null;
  specifications: Record<string, string>;
  units: string[];
  default_unit: string;
  image_url: string | null;
  active: boolean;
};
export function catalogUnits(product: Product | undefined, category: ProductCategory | undefined) {
  if (!product) return [];
  const configured = category?.units ?? [];
  return configured.length
    ? product.units.filter((unit) => configured.includes(unit))
    : product.units;
}
export function isCatalogLineAvailable(
  line: { product_id: string; unit: string },
  products: Product[] | undefined,
  categories: ProductCategory[] | undefined,
) {
  const product = products?.find((item) => item.id === line.product_id);
  const category = categories?.find((item) => item.id === product?.category_id);
  return (
    !!product?.active &&
    !!category &&
    category.active !== false &&
    catalogUnits(product, category).includes(line.unit)
  );
}
export type SalesState = "draft" | "submitted" | "returned" | "confirmed" | "cancelled";
export type Sale = {
  id: string;
  sales_number: number;
  lead_id: string;
  project_id: string | null;
  employee_id: string;
  team_id: string | null;
  created_by: string;
  ordered_on: string;
  reference: string | null;
  remarks: string | null;
  total: string | number;
  status: SalesState;
  updated_at: string;
  decision_reason: string | null;
};
export type SaleItem = {
  id: string;
  order_id: string;
  product_id: string;
  product_name: string;
  product_code: string;
  category_name: string;
  specifications: Record<string, string>;
  unit: string;
  quantity: string | number;
  unit_price: string | number;
  discount: string | number;
  line_total: string | number;
};
export type Delivery = {
  id: string;
  order_id: string;
  employee_id: string;
  delivery_number: number;
  delivered_on: string;
  reference: string | null;
  remarks: string | null;
  status: SalesState;
  updated_at: string;
  decision_reason: string | null;
};
export type DeliveryItem = {
  delivery_id: string;
  order_item_id: string;
  quantity: string | number;
};
export type SalesReport = {
  total: string;
  orders: number;
  month_total: string;
  products: {
    product_id: string;
    product_code: string;
    product_name: string;
    unit: string;
    ordered: string;
    supplied: string;
    remaining: string;
    sales: string;
  }[];
  months: { month: string; total: string }[];
  customers: { lead_id: string; total: string }[];
  employees: { employee_id: string; total: string }[];
};

export const dhakaDate = (date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);

export function dhakaTime(value: string, date = false) {
  return new Intl.DateTimeFormat("en-BD", {
    timeZone: "Asia/Dhaka",
    ...(date ? { dateStyle: "medium" } : {}),
    timeStyle: "short",
    hour12: true,
  }).format(new Date(value));
}
export function inTrackingHours(settings: TrackingSettings, now = new Date()) {
  const local = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  const day = local.getUTCDay();
  const time = local.toISOString().slice(11, 19);
  const start = settings.starts_at.length === 5 ? settings.starts_at + ":00" : settings.starts_at;
  const end = settings.ends_at.length === 5 ? settings.ends_at + ":00" : settings.ends_at;
  return start < end
    ? settings.working_days.includes(day) && time >= start && time < end
    : (settings.working_days.includes(day) && time >= start) ||
        (settings.working_days.includes((day + 6) % 7) && time < end);
}

export function distanceMeters(
  a: Pick<Point, "latitude" | "longitude">,
  b: Pick<Point, "latitude" | "longitude">,
) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.latitude - a.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((b.longitude - a.longitude) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function analyzeTravel(points: Point[], stopMinutes: number, maxGapMinutes: number) {
  const segments: Point[][] = [];
  const routeSegments: Point[][] = [];
  const stops: { point: Point; endedAt: string; minutes: number }[] = [];
  let distance = 0;
  let segment: Point[] = [];
  let routeSegment: Point[] = [];
  let invalidGap = false;
  let anchor: Point | undefined;
  let previous: Point | undefined;
  const time = (p: Point) => Date.parse(p.recorded_at);
  function finishStop() {
    if (anchor && previous && (time(previous) - time(anchor)) / 60000 >= stopMinutes) {
      stops.push({
        point: anchor,
        endedAt: previous.recorded_at,
        minutes: (time(previous) - time(anchor)) / 60000,
      });
    }
  }
  for (const point of points) {
    if (
      !Number.isFinite(time(point)) ||
      !Number.isFinite(point.latitude) ||
      !Number.isFinite(point.longitude) ||
      Math.abs(point.latitude) > 90 ||
      Math.abs(point.longitude) > 180
    ) {
      invalidGap = true;
      continue;
    }
    const elapsed = previous ? (time(point) - time(previous)) / 1000 : Infinity;
    const movement = previous ? distanceMeters(previous, point) : 0;
    if (elapsed <= 0) continue;
    if (
      !previous ||
      invalidGap ||
      point.tracking_gap_before ||
      elapsed > maxGapMinutes * 60 ||
      movement > elapsed * 70 + 200
    ) {
      finishStop();
      segment = [];
      segments.push(segment);
      routeSegment = [point];
      routeSegments.push(routeSegment);
      anchor = point;
      invalidGap = false;
    } else {
      const lastDrawn = routeSegment.at(-1)!;
      const displacement = distanceMeters(lastDrawn, point);
      const uncertainty = Math.max(35, lastDrawn.accuracy_m ?? 0, point.accuracy_m ?? 0);
      // Compare against the last retained position so consistent, gradual movement still accumulates.
      if (displacement > uncertainty) {
        routeSegment.push(point);
        distance += displacement;
      }
      if (anchor && distanceMeters(anchor, point) > Math.max(50, point.accuracy_m ?? 0)) {
        finishStop();
        anchor = point;
      }
    }
    segment.push(point);
    previous = point;
  }
  finishStop();
  return { distance, segments, routeSegments, stops };
}
