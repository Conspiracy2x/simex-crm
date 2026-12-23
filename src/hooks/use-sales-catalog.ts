import { useQuery } from "@tanstack/react-query";
import { crmTable, type ProductCategory } from "@/lib/customer-workflows";

export function useSalesCategories() {
  return useQuery({
    queryKey: ["crm-categories"],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_product_categories")
        .select("*")
        .order("display_order")
        .order("name");
      if (error) throw error;
      return (data ?? []) as ProductCategory[];
    },
  });
}
