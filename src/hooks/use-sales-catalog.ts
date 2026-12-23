import { useQuery } from "@tanstack/react-query";
import { crmTable, type Product, type ProductCategory } from "@/lib/customer-workflows";

export function useSalesCatalog(enabled = true) {
  const products = useQuery({
    queryKey: ["crm-products"],
    enabled,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_products").select("*").order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as Product[];
    },
  });
  const categories = useQuery({
    queryKey: ["crm-categories"],
    enabled,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_product_categories")
        .select("*")
        .order("display_order")
        .order("name");
      if (error) throw new Error(error.message);
      return (data ?? []) as ProductCategory[];
    },
  });
  return { products, categories };
}
