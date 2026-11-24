import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export const memberStatsQueryOptions = queryOptions({
  queryKey: ["member-stats"],
  queryFn: async () => {
    const { data, error } = await supabase.rpc("get_member_stats");
    if (error) throw error;
    return new Map((data ?? []).map((r) => [r.user_id, r]));
  },
});
export function useMemberStats() {
  return useQuery(memberStatsQueryOptions);
}
