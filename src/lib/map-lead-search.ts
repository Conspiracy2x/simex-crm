import type { MapLeadRow } from "@/hooks/use-leads";
import { leadCode } from "@/lib/crm";

export const normalizeLeadSearch = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

export function findMapLeadMatches(
  leads: readonly MapLeadRow[],
  categories: ReadonlyMap<string, { name: string }>,
  query: string,
) {
  const needle = normalizeLeadSearch(query);
  if (!needle) return [];
  const terms = needle.split(" ");
  const phone = /^[+\d\s().-]+$/.test(needle) ? needle.replace(/\D/g, "") : "";
  const found = new Map<string, { lead: MapLeadRow; rank: number }>();
  for (const lead of leads) {
    if (lead.deleted_at) continue;
    const category = lead.company_category_id
      ? (categories.get(lead.company_category_id)?.name ?? "")
      : "Uncategorized";
    const fields = [
      lead.company_name,
      lead.name,
      leadCode(lead.lead_number),
      lead.id,
      lead.email,
      lead.phone,
      lead.address,
      lead.source,
      category,
      lead.lead_number?.toString(),
    ].map((value) => normalizeLeadSearch(value ?? ""));
    const knownPhone = lead.phone?.replace(/\D/g, "") ?? "";
    const phoneRank =
      phone.length >= 3 && knownPhone === phone
        ? 0
        : phone.length >= 3 && knownPhone.includes(phone)
          ? 2
          : Infinity;
    const rank = fields.includes(needle)
      ? 0
      : fields.slice(0, 4).some((field) => field.startsWith(needle))
        ? 1
        : fields.some((field) => field.includes(needle))
          ? 2
          : terms.every((term) => fields.some((field) => field.includes(term)))
            ? 3
            : Infinity;
    const best = Math.min(rank, phoneRank);
    if (Number.isFinite(best) && best < (found.get(lead.id)?.rank ?? Infinity))
      found.set(lead.id, { lead, rank: best });
  }
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || b.lead.updated_at.localeCompare(a.lead.updated_at))
    .slice(0, 12)
    .map(({ lead }) => lead);
}
