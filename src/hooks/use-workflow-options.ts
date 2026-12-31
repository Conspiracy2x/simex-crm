import { useQuery } from "@tanstack/react-query";
import { useMe } from "@/hooks/use-me";
import { crmTable } from "@/lib/customer-workflows";

export const workflowKinds = {
  vehicle_purpose: "Vehicle booking purposes",
  visit_purpose: "Visit purposes",
  visit_outcome: "Visit outcomes",
  follow_up_action: "Follow-up actions",
  task_type: "Task types",
  lead_source: "Lead sources",
  meeting_purpose: "Meeting purposes",
  meeting_outcome: "Meeting outcomes",
} as const;
export type WorkflowKind = keyof typeof workflowKinds;
export type WorkflowOption = {
  id: string;
  kind: WorkflowKind;
  label: string;
  position: number;
  active: boolean;
};

export function useWorkflowOptions() {
  const me = useMe();
  return useQuery({
    queryKey: ["crm-workflow-options", me.profile.organization_id, me.id],
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await crmTable("crm_dropdown_options")
        .select("id,kind,label,position,active")
        .eq("organization_id", me.profile.organization_id)
        .order("position")
        .order("label")
        .order("id")
        .abortSignal(signal);
      if (error) throw error;
      return (data ?? []) as WorkflowOption[];
    },
  });
}

export function workflowLabels(rows: WorkflowOption[] | undefined, kind: WorkflowKind) {
  return (rows ?? []).filter((row) => row.active && row.kind === kind).map((row) => row.label);
}
