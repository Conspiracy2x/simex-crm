import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useMe } from "@/hooks/use-me";
import { personName, usePeople } from "@/hooks/use-directory";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { crmRpc } from "@/lib/customer-workflows";

export function ReportingManager({ employee }: { employee: string }) {
  const me = useMe();
  const roster = useMapReporting();
  const { data: people = [] } = usePeople();
  const client = useQueryClient();
  const assignment = roster.data?.find((person) => person.id === employee);
  const mutation = useMutation({
    mutationFn: (manager: string) =>
      crmRpc("crm_set_reporting_manager", {
        _employee: employee,
        _manager: manager === "none" ? null : manager,
      }),
    onSuccess: async () => {
      await Promise.all(
        [
          "crm-reporting",
          "crm-member-activity",
          "map-tasks",
          "locations",
          "crm-visits",
          "crm-last-visits",
        ].map((key) => client.invalidateQueries({ queryKey: [key] })),
      );
      toast.success("Reporting manager saved");
    },
    onError: (error) => toast.error(error.message),
  });
  if (!me.isAdmin || !assignment) return null;
  return (
    <label className="grid min-w-0 gap-1 text-xs">
      Reporting manager
      <select
        className="h-10 min-w-0 rounded-md border bg-background px-2"
        value={assignment.manager_id ?? (assignment.has_assignment ? "none" : "")}
        disabled={mutation.isPending}
        onChange={(event) => mutation.mutate(event.target.value)}
      >
        <option value="" disabled>
          Unassigned · Existing team scope
        </option>
        <option value="none">No reporting manager</option>
        {people
          .filter((p) => p.role === "manager" && p.status === "active")
          .map((p) => (
            <option key={p.id} value={p.id}>
              {personName(p)}
            </option>
          ))}
      </select>
      {!assignment.has_assignment && assignment.manager_id && (
        <span className="text-muted-foreground">From primary team membership</span>
      )}
    </label>
  );
}
