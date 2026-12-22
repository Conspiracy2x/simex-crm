const monthFormat = new Intl.DateTimeFormat("en", { timeZone: "Asia/Dhaka", month: "long" });
const yearFormat = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Dhaka",
  month: "long",
  year: "numeric",
});

export type SalesPeriod = {
  key: "total" | "current" | "previous";
  start_on: string | null;
  end_before: string | null;
  total: string;
  orders: number;
  customers: number;
};

export function reportingMonths(now = new Date()) {
  const utc = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  const month = utc.getUTCMonth();
  const year = utc.getUTCFullYear();
  const iso = (shift: number) =>
    new Date(Date.UTC(year, month + shift, 1)).toISOString().slice(0, 10);
  return { current: iso(0), previous: iso(-1), next: iso(1) };
}

export function periodLabel(start: string | null, includeYear = false) {
  if (!start) return includeYear ? "All-time confirmed sales" : "Total Sales";
  return (includeYear ? yearFormat : monthFormat).format(new Date(start + "T00:00:00Z"));
}
