import { fleetAvailabilityOptions } from "@/lib/vehicles";
import { VisitPurposeSelect } from "./visit-purpose-select";
import { resolveVisitPurpose } from "@/lib/visit-purposes";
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
  const [purpose, setPurpose] = useState("");
  const [bookVehicle, setBookVehicle] = useState(false);
  const fleet = useQuery({ ...fleetAvailabilityOptions, enabled: bookVehicle });
  const [vehicleRequest] = useState(() => crypto.randomUUID());
  const [selectedVehicle, setSelectedVehicle] = useState("");
  const [vehicleStart, setVehicleStart] = useState("");
  const [vehicleEnd, setVehicleEnd] = useState("");
  const check = useQuery({
    queryKey: ["fleet", "visit-check", selectedVehicle, vehicleStart, vehicleEnd],
    enabled:
      bookVehicle &&
      !!selectedVehicle &&
      !!vehicleStart &&
      !!vehicleEnd &&
      vehicleStart < vehicleEnd,
    queryFn: () =>
      crmRpc<{
        available: boolean;
        reason?: string;
        conflict?: { start: string; end: string | null };
      }>("crm_vehicle_check", {
        _data: {
          vehicle_id: selectedVehicle,
          starts_at: vehicleStart + ":00+06:00",
          ends_at: vehicleEnd + ":00+06:00",
        },
      }),
  });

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
    mutationFn: ({
      visit,
      booking,
    }: {
      visit: Record<string, unknown>;
      booking?: Record<string, unknown> | undefined;
    }) =>
      booking
        ? crmRpc("crm_schedule_visit_with_vehicle", {
            _lead: lead,
            _visit: visit,
            _booking: booking,
          })
        : crmRpc("crm_schedule_customer_visit", { _lead: lead, _data: visit }),
    onSuccess: async () => {
      await Promise.all(
        ["tasks", "map-tasks", "lead-detail", "crm-member-activity", "fleet"].map((key) =>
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
    const actualPurpose = resolveVisitPurpose(purpose, String(data.get("purpose_custom") ?? ""));
    if (!actualPurpose) return void toast.error("Choose or describe a visit purpose");
    data.delete("purpose_custom");
    if (!mutation.isPending)
      mutation.mutate({
        visit: {
          ...Object.fromEntries(data),
          purpose: actualPurpose,
          request_id: requestId,
          due_at: data.get("due_at") + "+06:00",
        },
        booking: bookVehicle
          ? {
              vehicle_id: selectedVehicle,
              request_id: vehicleRequest,
              booking_type: "hourly",
              starts_at: data.get("vehicle_start") + ":00+06:00",
              ends_at: data.get("vehicle_end") + ":00+06:00",
              purpose: "Customer visit",
              passengers: 1,
            }
          : undefined,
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
          <VisitPurposeSelect value={purpose} onChange={setPurpose} />
          <FormField label="Planned date and time">
            <Input name="due_at" type="datetime-local" required />
          </FormField>
          <FormField label="Notes">
            <Textarea name="notes" maxLength={2000} rows={2} />
          </FormField>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={bookVehicle}
              onChange={(e) => setBookVehicle(e.target.checked)}
            />
            Book a company vehicle
          </label>
          {bookVehicle && (
            <div className="grid gap-2 rounded-lg border p-3">
              <FormField label="Vehicle and driver">
                <select
                  required
                  className={compactSelect}
                  value={selectedVehicle}
                  onChange={(e) => setSelectedVehicle(e.target.value)}
                >
                  <option value="">Select vehicle</option>
                  {fleet.data?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {v.driver_name ?? "Unassigned"} · {v.status.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Departure date and time">
                <Input
                  type="datetime-local"
                  name="vehicle_start"
                  required
                  value={vehicleStart}
                  onChange={(e) => setVehicleStart(e.target.value)}
                />
              </FormField>
              <FormField label="Expected return date and time">
                <Input
                  type="datetime-local"
                  name="vehicle_end"
                  required
                  value={vehicleEnd}
                  onChange={(e) => setVehicleEnd(e.target.value)}
                />
              </FormField>
              {check.isFetching && (
                <p className="text-xs text-muted-foreground">Checking vehicle availability…</p>
              )}
              {check.data && !check.data.available && (
                <p className="text-sm text-destructive">
                  {check.data.reason ??
                    "Vehicle or driver has a conflicting reservation or unavailable period."}
                </p>
              )}
              {fleet.isError && (
                <p className="text-sm text-destructive">Vehicle availability could not load.</p>
              )}
              <p className="text-xs text-muted-foreground">
                The visit and vehicle booking are saved together or neither is saved.
              </p>
            </div>
          )}
          <Button
            type="submit"
            disabled={
              mutation.isPending ||
              (bookVehicle &&
                (!selectedVehicle || check.isFetching || check.data?.available === false))
            }
          >
            Schedule Visit
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
