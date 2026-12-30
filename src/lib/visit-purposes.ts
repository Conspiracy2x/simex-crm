// Presentation categories only. Selectable labels and order always come from workflow settings.
import type { WorkflowOption } from "@/hooks/use-workflow-options";

const categories: Record<string, readonly string[]> = {
  "Business Development": [
    "Client introduction",
    "New business opportunity",
    "Relationship building",
    "Project inquiry",
    "Market research",
  ],
  Sales: [
    "Sales discussion",
    "Product presentation",
    "Product demonstration",
    "Quotation discussion",
    "Price negotiation",
    "Order confirmation",
  ],
  "Projects and Engineering": [
    "Project discussion",
    "Site inspection",
    "Site measurement",
    "Technical discussion",
    "Project feasibility",
    "Project progress review",
  ],
  "Tender and BOQ": [
    "Tender discussion",
    "BOQ collection",
    "BOQ clarification",
    "Bid submission",
    "Tender follow-up",
  ],
  "Supply and Logistics": [
    "Material requirement discussion",
    "Delivery coordination",
    "Material inspection",
    "Sample submission",
    "Stock availability discussion",
  ],
  "Customer Follow-up": [
    "General follow-up",
    "Quotation follow-up",
    "Order follow-up",
    "Project follow-up",
    "Decision follow-up",
  ],
  "After-Sales": [
    "Customer feedback",
    "Complaint resolution",
    "Technical support",
    "Quality inspection",
    "After-sales service",
  ],
  Documentation: [
    "Document collection",
    "Document submission",
    "Contract discussion",
    "Contract signing",
  ],
  General: ["Client meeting", "Courtesy visit", "Management meeting", "Other"],
};
const normalize = (label: string) => label.trim().toLowerCase();
const categoryByLabel = new Map(
  Object.entries(categories).flatMap(([category, labels]) =>
    labels.map((label) => [normalize(label), category] as const),
  ),
);
categoryByLabel.set("customer follow-up", "Customer Follow-up");
categoryByLabel.set("order discussion", "Sales");

export function groupVisitPurposes(rows: WorkflowOption[] | undefined) {
  const seen = new Set<string>();
  const groups = new Map<string, string[]>();
  for (const row of [...(rows ?? [])].sort(
    (a, b) => a.position - b.position || a.label.localeCompare(b.label),
  )) {
    const key = normalize(row.label);
    if (row.kind !== "visit_purpose" || !row.active || !key || seen.has(key)) continue;
    seen.add(key);
    const category = categoryByLabel.get(key) ?? "Custom purposes";
    const labels = groups.get(category) ?? [];
    labels.push(row.label);
    groups.set(category, labels);
  }
  return [...groups].map(([category, labels]) => ({ category, labels }));
}

export function frequentVisitPurposes(
  rows: WorkflowOption[] | undefined,
  usage: Record<string, number> = {},
) {
  const seen = new Set<string>();
  return [...(rows ?? [])]
    .sort((a, b) => a.position - b.position || a.label.localeCompare(b.label))
    .filter((row) => {
      const key = normalize(row.label);
      if (!row.active || row.kind !== "visit_purpose" || !key || key === "other" || seen.has(key))
        return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => (usage[b.id] ?? 0) - (usage[a.id] ?? 0))
    .slice(0, 3)
    .map((row) => row.label);
}

export function resolveVisitPurpose(value: string, custom: string) {
  return (normalize(value) === "other" ? custom : value).trim();
}

export type ScheduledVisitPurpose = {
  id: string;
  due_at: string | null;
  visit_location_id: string | null;
  visit_purpose: string | null;
};

// Mirror the current database matching rule for the signed-in employee's pending visits.
// This is only a form suggestion: the existing database trigger still decides which task completes.
export function matchingVisitPurpose(
  rows: ScheduledVisitPurpose[],
  arrival: number,
  location: string | null,
) {
  if (!Number.isFinite(arrival)) return null;
  const day = (time: number) => Math.floor((time + 6 * 3600000) / 86400000);
  return (
    [...rows]
      .filter((row) => {
        const due = Date.parse(row.due_at ?? "");
        return (
          (row.visit_location_id === null || row.visit_location_id === location) &&
          Number.isFinite(due) &&
          day(due) === day(arrival) &&
          Math.abs(due - arrival) <= 2 * 3600000
        );
      })
      .sort(
        (a, b) =>
          Number(!!b.visit_location_id) - Number(!!a.visit_location_id) ||
          Math.abs(Date.parse(a.due_at!) - arrival) - Math.abs(Date.parse(b.due_at!) - arrival) ||
          a.id.localeCompare(b.id),
      )[0]?.visit_purpose ?? null
  );
}
