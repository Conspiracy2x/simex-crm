import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { personName, usePeople } from "@/hooks/use-directory";
import { useMe } from "@/hooks/use-me";
import { crmRpc, crmTable, type CustomerLocation } from "@/lib/customer-workflows";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormField, compactSelect } from "./customer-workspace";

export function VisitSchedule({ lead, close }: { lead: string; close: () => void }) {
  const { data: workflowOptions } = useWorkflowOptions();
  const visitPurposes = workflowLabels(workflowOptions, "visit_purpose");
  const me = useMe();
  const { data: people = [] } = usePeople();
  const client = useQueryClient();
  const [requestId] = useState(() => crypto.randomUUID());
  const members = useMapReporting();
  const locations = useQuery({
    queryKey: ["crm-visit-schedule-locations", lead],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_customer_locations")
        .select("id,name")
        .eq("lead_id", lead)
        .eq("active", true)
        .order("name");
      if (error) throw error;
      return (data ?? []) as Pick<CustomerLocation, "id" | "name">[];
    },
  });
  const mutation = useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      crmRpc("crm_schedule_customer_visit", { _lead: lead, _data: data }),
    onSuccess: async () => {
      await Promise.all(
        ["tasks", "map-tasks", "lead-detail", "crm-member-activity"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      toast.success("Visit scheduled");
      close();
    },
    onError: (error) => toast.error(error.message),
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!mutation.isPending)
      mutation.mutate({
        ...Object.fromEntries(data),
        request_id: requestId,
        due_at: data.get("due_at") + "+06:00",
      });
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Schedule Visit</DialogTitle>
          <DialogDescription>
            Create a customer visit task. Scheduled times use Asia/Dhaka.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          <FormField label="Location">
            <select className={compactSelect} name="location_id">
              <option value="">Any customer location</option>
              {locations.data?.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Employee">
            <select name="employee_id" className={compactSelect} defaultValue={me.id} required>
              <option value={me.id}>Myself</option>
              {people
                .filter(
                  (p) =>
                    p.id !== me.id &&
                    p.status === "active" &&
                    (me.isAdmin ||
                      (me.isManager &&
                        p.role === "employee" &&
                        members.data?.some((member) => member.id === p.id))),
                )
                .map((person) => (
                  <option key={person.id} value={person.id}>
                    {personName(person)}
                  </option>
                ))}
            </select>
          </FormField>
          <FormField label="Purpose">
            <select name="purpose" className={compactSelect} required>
              <option value="">Select a purpose</option>
              {visitPurposes.map((purpose) => (
                <option key={purpose}>{purpose}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Planned date and time">
            <Input name="due_at" type="datetime-local" required />
          </FormField>
          <FormField label="Notes">
            <Textarea name="notes" maxLength={2000} rows={2} />
          </FormField>
          <Button type="submit" disabled={mutation.isPending}>
            Schedule Visit
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
