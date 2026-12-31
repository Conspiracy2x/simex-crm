import { queryOptions } from "@tanstack/react-query";
import { crmRpc, crmTable, type SalesState } from "./customer-workflows";
import { securedMoney } from "./secured-money";

export type SalesItem = {
  id: string;
  category_id: string | null;
  category_name: string;
  product_name: string;
  quantity: string;
  unit: string;
  value: string | null;
  description: string | null;
  specifications: Record<string, string>;
};

export type SalesOrderDocument = {
  path: string;
  name: string;
  mime: string;
  size: number;
  uploaded_by: string;
  uploaded_at?: string;
};
export type PendingSalesOrderDocument = SalesOrderDocument & { reference: string };

export type SalesRecord = {
  id: string;
  source: "sale" | "historical";
  lead_id: string;
  sales_date: string;
  customer: string | null;
  logo: string | null;
  employee: string | null;
  recorded_by: string;
  status: SalesState;
  total: string | null;
  historical: boolean;
  remarks: string | null;
  decision_reason: string | null;
  updated_at: string;
  approved_by: string | null;
  approved_at: string | null;
  can_approve: boolean;
  can_contribute: boolean;
  has_delivery_history: boolean;
  items: SalesItem[];
  sales_order_number?: string | null;
  sales_order_document?: SalesOrderDocument | null;
  sales_order_pending?: PendingSalesOrderDocument | null;
};

export const salesStatuses: Record<SalesState, string> = {
  draft: "Draft",
  submitted: "Pending Approval",
  confirmed: "Approved",
  returned: "Returned",
  cancelled: "Cancelled",
};
export const salesValue = (value: string | null) =>
  value === null ? "Value Not Recorded" : securedMoney(value);
export const salesPageSize = 25;

export function salesFeedOptions(filters: Record<string, string | boolean>, page: number) {
  return queryOptions({
    queryKey: ["crm-sales", "feed", filters, page],
    queryFn: () =>
      crmRpc<{ rows: SalesRecord[]; count: number }>("crm_sales_feed", {
        _filters: filters,
        _offset: page * salesPageSize,
      }),
  });
}

export type RecentSale = {
  id: string;
  lead_id: string;
  customer: string;
  created_at: string;
  total: string;
  product_name: string | null;
  quantity: string | null;
  unit: string | null;
  item_count: number;
};

export function recentSalesOptions(organizationId: string, viewerId: string) {
  return queryOptions({
    queryKey: ["crm-sales", "recent", organizationId, viewerId],
    queryFn: ({ signal }) => crmRpc<RecentSale[]>("crm_recent_confirmed_sales", {}, signal),
  });
}

export const salesCustomersOptions = queryOptions({
  queryKey: ["crm-sales", "customers"],
  queryFn: async () => {
    const rows: { id: string; label: string }[] = [];
    for (let offset = 0; ; offset += 250) {
      const { data, error } = await crmTable("leads")
        .select("id,name,company_name,lead_number")
        .is("deleted_at", null)
        .order("id")
        .range(offset, offset + 249);
      if (error) throw error;
      for (const lead of data ?? [])
        rows.push({
          id: String(lead["id"]),
          label: `${lead["company_name"]?.trim() || lead["name"]} · L-${lead["lead_number"]}`,
        });
      if ((data ?? []).length < 250) return rows.sort((a, b) => a.label.localeCompare(b.label));
    }
  },
});
