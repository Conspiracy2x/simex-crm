const dhakaDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function visitRecency(latest: string | undefined, now: number) {
  if (!latest || !Number.isFinite(Date.parse(latest))) return "Never visited";
  const days = Math.max(
    0,
    (Date.parse(dhakaDay.format(now)) - Date.parse(dhakaDay.format(new Date(latest)))) / 86400000,
  );
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return `${months} ${months === 1 ? "month" : "months"} ago`;
}

export function showVisitLabel(stamp: string | undefined, now: number) {
  const time = Date.parse(stamp ?? "");
  return Number.isFinite(time) && time <= now;
}
