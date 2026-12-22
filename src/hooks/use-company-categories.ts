import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { CompanyCategory } from "@/lib/company-categories";
import { useMe } from "./use-me";

type Public = Database["public"];
type Leads = Public["Tables"]["leads"];
type CategoryColumn = {
  company_category_id?: string | null;
  relationship_type?: string;
  customer_since?: string | null;
  products_of_interest?: string | null;
};
type CategoryDatabase = Omit<Database, "public"> & {
  public: Omit<Public, "Tables"> & {
    Tables: Omit<Public["Tables"], "leads"> & {
      leads: Omit<Leads, "Row" | "Insert" | "Update"> & {
        Row: Leads["Row"] & CategoryColumn & { company_category_id: string | null };
        Insert: Leads["Insert"] & CategoryColumn;
        Update: Leads["Update"] & CategoryColumn;
      };
      company_categories: {
        Row: CompanyCategory;
        Insert: Omit<CompanyCategory, "id">;
        Update: Partial<Omit<CompanyCategory, "id" | "organization_id">>;
        Relationships: [];
      };
    };
  };
};

// Add the pending migration's types locally. The generated Supabase contract stays untouched.
export const categoryDb = supabase as unknown as SupabaseClient<CategoryDatabase>;

export function useCompanyCategories() {
  const me = useMe();
  const organization = me.profile.organization_id;
  const query = useQuery({
    queryKey: ["company-categories", organization],
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const { data, error } = await categoryDb
        .from("company_categories")
        .select("*")
        .eq("organization_id", organization)
        .order("display_order")
        .order("name")
        .abortSignal(signal);
      if (error) throw error;
      return data;
    },
  });
  return query;
}

export function useRefreshCompanyCategories() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["company-categories"] });
}
