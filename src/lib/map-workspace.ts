const dhakaDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Dhaka",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function visitRecency(latest: string | undefined, now: number) {
  if (!latest) return "Never visited";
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

export const visitPurposes = [
  "Client introduction",
  "Sales discussion",
  "Product presentation",
  "Customer follow-up",
  "Site inspection",
  "Quotation discussion",
  "Tender discussion",
  "Technical discussion",
  "Relationship building",
  "Order discussion",
  "Complaint resolution",
  "Document submission",
  "Other",
];
export const visitOutcomes = [
  "Meeting successful",
  "Customer interested",
  "Quotation requested",
  "Follow-up required",
  "Decision pending",
  "Documents submitted",
  "Order confirmed",
  "Customer unavailable",
  "Not interested",
  "Other",
];
export const visitActions = [
  "No action required",
  "Call customer",
  "Send quotation",
  "Send documents",
  "Schedule another visit",
  "Arrange meeting",
  "Follow up",
  "Await customer response",
];
