import { useQuery } from "@tanstack/react-query";
import { useMe } from "@/hooks/use-me";
import { crmRpc } from "@/lib/customer-workflows";

export function useMapReporting() {
  const me = useMe();
  return useQuery({
    queryKey: ["crm-reporting", me.profile.organization_id, me.id],
    queryFn: ({ signal }) =>
      crmRpc<{ id: string; manager_id: string | null; has_assignment: boolean }[]>(
        "crm_map_members",
        {},
        signal,
      ),
  });
}
