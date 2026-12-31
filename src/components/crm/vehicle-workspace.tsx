import { useState, useRef, type FormEvent } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Car, ChevronLeft, ChevronRight, Plus, ArrowUp, ArrowDown, X } from "lucide-react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { FormField, compactSelect } from "./customer-workspace";
import { crmRpc, crmTable } from "@/lib/customer-workflows";
import { useMe } from "@/hooks/use-me";
import { usePeople, personName, useTeams } from "@/hooks/use-directory";
import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { salesCustomersOptions } from "@/lib/sales-records";
import { serializeSafeCsv } from "@/lib/csv";
import {
  fleetAvailabilityOptions,
  fleetCalendarOptions,
  fleetTodayOptions,
  fleetDate,
  fleetDateTime,
  fleetTime,
  fleetPeriod,
  shiftFleetDate,
  fleetStates,
  fleetColours,
  vehiclePurposes,
  cancellationReasons,
  type FleetVehicle,
  type FleetBooking,
} from "@/lib/vehicles";

const panel = "min-w-0 rounded-lg border bg-card p-3";
function Status({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span
        className={"size-2 shrink-0 rounded-full " + (fleetColours[status] ?? "bg-slate-400")}
      />
      {fleetStates[status] ?? status}
    </span>
  );
}
function useFleetAction(close?: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ name, args }: { name: string; args: Record<string, unknown> }) =>
      crmRpc(name, args),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["fleet"] });
      toast.success("Saved");
      close?.();
    },
    onError: (e) => toast.error(e.message),
  });
}
function useHolders() {
  const me = useMe();
  const people = usePeople();
  const reporting = useMapReporting();
  return {
    me,
    people: (people.data ?? []).filter(
      (p) =>
        p.status === "active" &&
        (p.id === me.id ||
          me.isAdmin ||
          (me.isManager && p.role === "employee" && reporting.data?.some((r) => r.id === p.id))),
    ),
  };
}
function HolderSelect({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  const { me, people } = useHolders();
  return (
    <select className={compactSelect} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value={me.id}>Myself</option>
      {people
        .filter((p) => p.id !== me.id)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {personName(p)}
          </option>
        ))}
    </select>
  );
}
type Stop = { key: string; lead_id: string; location_id: string; destination: string };
function StopEditor({
  stop,
  update,
  remove,
  move,
}: {
  stop: Stop;
  update: (s: Stop) => void;
  remove: () => void;
  move: (n: number) => void;
}) {
  const [search, setSearch] = useState("");
  const customers = useQuery(salesCustomersOptions);
  const locations = useQuery({
    queryKey: ["fleet", "locations", stop.lead_id],
    enabled: !!stop.lead_id,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_customer_locations")
        .select("id,name,address")
        .eq("lead_id", stop.lead_id)
        .eq("active", true);
      if (error) throw error;
      return data as { id: string; name: string; address: string | null }[];
    },
  });
  return (
    <div className="grid gap-2 rounded-md border p-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">Destination</span>
        <div className="flex">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Move up"
            onClick={() => move(-1)}
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Move down"
            onClick={() => move(1)}
          >
            <ArrowDown className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Remove stop"
            onClick={remove}
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>
      <Input
        aria-label="Search customers"
        placeholder="Search customers (optional)"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <select
        className={compactSelect}
        aria-label="Customer"
        value={stop.lead_id}
        onChange={(e) =>
          update({ ...stop, lead_id: e.target.value, location_id: "", destination: "" })
        }
      >
        <option value="">Custom destination</option>
        {customers.data
          ?.filter(
            (c) => c.id === stop.lead_id || c.label.toLowerCase().includes(search.toLowerCase()),
          )
          .map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
      </select>
      {stop.lead_id && (
        <select
          className={compactSelect}
          aria-label="Saved location"
          value={stop.location_id}
          onChange={(e) => {
            const loc = locations.data?.find((l) => l.id === e.target.value);
            update({
              ...stop,
              location_id: e.target.value,
              destination: loc?.address || loc?.name || "",
            });
          }}
        >
          <option value="">Customer / custom location</option>
          {locations.data?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      )}
      <Input
        aria-label="Destination address"
        placeholder="Destination address"
        value={stop.destination}
        required={!stop.lead_id}
        disabled={!!stop.location_id}
        onChange={(e) => update({ ...stop, destination: e.target.value })}
      />
    </div>
  );
}
export function VehicleBookingForm({
  vehicle,
  close,
  date = fleetDate(),
  start = "10:00",
}: {
  vehicle?: string | undefined;
  close: () => void;
  date?: string | undefined;
  start?: string | undefined;
}) {
  const { me, people } = useHolders();
  const q = useQuery(fleetAvailabilityOptions);
  const options = useWorkflowOptions();
  const purposes = options.data ? workflowLabels(options.data, "vehicle_purpose") : vehiclePurposes;
  const [id, setId] = useState(vehicle ?? "");
  const [holder, setHolder] = useState(me.id);
  const [kind, setKind] = useState("hourly"),
    [day, setDay] = useState(date),
    [startTime, setStart] = useState(start),
    [endDay, setEndDay] = useState(shiftFleetDate(date, 1)),
    [end, setEnd] = useState("17:00");
  const [purpose, setPurpose] = useState(""),
    [other, setOther] = useState(""),
    [passengers, setPassengers] = useState(1),
    [remarks, setRemarks] = useState("");
  const [stops, setStops] = useState<Stop[]>([]);
  const [confirm, setConfirm] = useState(false);
  const request = useRef(crypto.randomUUID());
  const save = useFleetAction(close);
  const selected = q.data?.find((v) => v.id === id);
  const period = fleetPeriod(kind, day, startTime, endDay, end);
  const duration = (Date.parse(period.ends_at) - Date.parse(period.starts_at)) / 3600000;
  const check = useQuery({
    queryKey: ["fleet", "check", id, period],
    enabled: confirm && !!id && duration > 0,
    queryFn: () =>
      crmRpc<{
        available: boolean;
        reason?: string;
        conflict?: { start: string; end: string | null };
      }>("crm_vehicle_check", { _data: { ...period, vehicle_id: id } }),
    staleTime: 0,
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    if (!selected || !Number.isFinite(duration) || duration <= 0)
      return void toast.error("Choose a vehicle and valid reservation period");
    if (!confirm) {
      setConfirm(true);
      return;
    }
    save.mutate({
      name: "crm_vehicle_book",
      args: {
        _data: {
          ...period,
          vehicle_id: id,
          holder_id: holder,
          booking_type: kind,
          purpose: purpose === "Other" ? other.trim() : purpose,
          passengers,
          remarks,
          request_id: request.current,
          destinations: stops.map(({ lead_id, location_id, destination }) => ({
            lead_id,
            location_id,
            destination,
          })),
        },
      },
    });
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && close()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{confirm ? "Confirm vehicle booking" : "Book Vehicle"}</DialogTitle>
          <DialogDescription>
            Reservations are confirmed instantly if available. Times use Asia/Dhaka.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid min-w-0 gap-3">
          {confirm ? (
            <div className={panel}>
              <p className="font-medium">
                {selected?.name} · {selected?.registration}
              </p>
              <p className="text-sm">
                Holder:{" "}
                {holder === me.id ? "Myself" : personName(people.find((p) => p.id === holder))}
              </p>
              <p className="text-sm">Driver: {selected?.driver_name ?? "Unassigned"}</p>
              <p className="text-sm">
                {fleetDateTime(period.starts_at)} – {fleetDateTime(period.ends_at)}
              </p>
              <p className="text-sm">
                {duration.toLocaleString()} hours · {selected?.buffer_minutes} min buffer ·{" "}
                {passengers} passengers
              </p>
              <p className="text-sm">{purpose === "Other" ? other : purpose}</p>
              {stops.map((s) => (
                <p key={s.key} className="break-words text-xs">
                  {s.destination || "Selected customer"}
                </p>
              ))}
              {confirm && check.isLoading && <p className="text-xs">Checking availability…</p>}
              {check.data && !check.data.available && (
                <p className="text-sm text-destructive">
                  {check.data.reason ?? "Conflicting reservation or maintenance"}
                  {check.data.conflict &&
                    " · " +
                      fleetDateTime(check.data.conflict.start) +
                      " – " +
                      (check.data.conflict.end
                        ? fleetDateTime(check.data.conflict.end)
                        : "Return unknown")}
                  . Choose another vehicle or period.
                </p>
              )}
              {save.error && (
                <p className="mt-2 text-sm text-destructive">
                  {save.error.message}. Try another period or vehicle.
                </p>
              )}
            </div>
          ) : (
            <>
              <FormField label="Vehicle">
                <select
                  required
                  className={compactSelect}
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                >
                  <option value="">Select vehicle</option>
                  {q.data?.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} · {fleetStates[v.status]} · {v.driver_name ?? "No driver"}
                    </option>
                  ))}
                </select>
              </FormField>
              {selected && (
                <p className="text-xs text-muted-foreground">
                  Driver: {selected.driver_name ?? "Unassigned"} · {selected.capacity} seats ·{" "}
                  {selected.buffer_minutes} min buffer{" "}
                  {selected.next_booking &&
                    "· Next reservation " + fleetDateTime(selected.next_booking.starts_at)}
                </p>
              )}
              <FormField label="Booking holder">
                <HolderSelect value={holder} onChange={setHolder} />
              </FormField>
              <FormField label="Booking type">
                <select
                  className={compactSelect}
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                >
                  <option value="hourly">Hourly</option>
                  <option value="full_day">Full day</option>
                  <option value="multi_day">Multi-day</option>
                </select>
              </FormField>
              <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                <FormField label="Start date">
                  <Input
                    type="date"
                    required
                    value={day}
                    min={fleetDate()}
                    onChange={(e) => e.target.value && setDay(e.target.value)}
                  />
                </FormField>
                {kind !== "full_day" && (
                  <FormField label="Departure time">
                    <Input
                      type="time"
                      required
                      value={startTime}
                      onChange={(e) => setStart(e.target.value)}
                    />
                  </FormField>
                )}
                {kind === "multi_day" && (
                  <FormField label="End date">
                    <Input
                      type="date"
                      required
                      value={endDay}
                      min={day}
                      onChange={(e) => e.target.value && setEndDay(e.target.value)}
                    />
                  </FormField>
                )}
                {kind !== "full_day" && (
                  <FormField label="Expected return">
                    <Input
                      type="time"
                      required
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  </FormField>
                )}
              </div>
              <FormField label="Purpose">
                <select
                  className={compactSelect}
                  required
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                >
                  <option value="">Select purpose</option>
                  {purposes.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </FormField>
              {purpose === "Other" && (
                <Input
                  required
                  maxLength={200}
                  placeholder="Describe purpose"
                  value={other}
                  onChange={(e) => setOther(e.target.value)}
                />
              )}
              <FormField label="Passengers">
                <Input
                  type="number"
                  min={1}
                  max={selected?.capacity ?? 100}
                  required
                  value={passengers}
                  onChange={(e) => setPassengers(Number(e.target.value))}
                />
              </FormField>
              {stops.map((s, i) => (
                <StopEditor
                  key={s.key}
                  stop={s}
                  update={(next) => setStops((old) => old.map((x) => (x.key === s.key ? next : x)))}
                  remove={() => setStops((old) => old.filter((x) => x.key !== s.key))}
                  move={(n) =>
                    setStops((old) => {
                      const next = [...old];
                      if (i + n < 0 || i + n >= next.length) return old;
                      [next[i], next[i + n]] = [next[i + n]!, next[i]!];
                      return next;
                    })
                  }
                />
              ))}
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setStops((old) => [
                    ...old,
                    { key: crypto.randomUUID(), lead_id: "", location_id: "", destination: "" },
                  ])
                }
                disabled={stops.length >= 30}
              >
                <Plus className="size-4" />
                Add customer or destination
              </Button>
              <FormField label="Remarks (optional)">
                <Input
                  value={remarks}
                  maxLength={2000}
                  onChange={(e) => setRemarks(e.target.value)}
                />
              </FormField>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => (confirm ? setConfirm(false) : close())}
              disabled={save.isPending}
            >
              {confirm ? "Back" : "Cancel"}
            </Button>
            <Button
              disabled={
                save.isPending ||
                q.isLoading ||
                (confirm && (check.isLoading || check.data?.available === false))
              }
            >
              {save.isPending ? "Saving…" : confirm ? "Confirm booking" : "Review booking"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function BookingDetail({ id, close }: { id: string; close: () => void }) {
  const me = useMe();
  const fleet = useQuery(fleetAvailabilityOptions);
  const [rescheduleVehicle, setRescheduleVehicle] = useState("");
  const [rescheduleStart, setRescheduleStart] = useState("");
  const q = useQuery({
    queryKey: ["fleet", "detail", id],
    queryFn: () => crmRpc<FleetBooking>("crm_vehicle_booking_detail", { _id: id }),
    refetchInterval: 15000,
  });
  const save = useFleetAction();
  const [action, setAction] = useState(""),
    [reason, setReason] = useState(cancellationReasons[0]),
    [custom, setCustom] = useState(""),
    [end, setEnd] = useState(""),
    [remark, setRemark] = useState("");
  const b = q.data;
  const request = useRef(crypto.randomUUID());
  function submit(e: FormEvent) {
    e.preventDefault();
    if (save.isPending) return;
    save.mutate(
      {
        name: action === "reschedule" ? "crm_vehicle_reschedule" : "crm_vehicle_transition",
        args: {
          _id: id,
          ...(action === "reschedule" ? {} : { _action: action }),
          _request: request.current,
          _data: {
            reason: action === "reschedule" ? custom : reason === "Other" ? custom : reason,
            remarks: remark,
            ends_at: end ? end + ":00+06:00" : undefined,
            ...(action === "reschedule"
              ? { vehicle_id: rescheduleVehicle, starts_at: rescheduleStart + ":00+06:00" }
              : {}),
          },
        },
      },
      {
        onSuccess: () => {
          setAction("");
          request.current = crypto.randomUUID();
        },
      },
    );
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{b?.vehicle_name ?? "Vehicle booking"}</DialogTitle>
          <DialogDescription>Reservation details</DialogDescription>
        </DialogHeader>
        {q.isLoading && <p>Loading…</p>}
        {q.isError && <p className="text-destructive">{q.error.message}</p>}
        {b && (
          <div className="grid gap-3 text-sm">
            <Status status={b.status} />
            <p>
              {b.holder_name} · {b.driver_name}
            </p>
            <p>
              {fleetDateTime(b.starts_at)} – {fleetDateTime(b.ends_at)}
            </p>
            <p>
              {b.purpose} · {b.passengers} passengers
            </p>
            {b.actual_start && <p>Started {fleetDateTime(b.actual_start)}</p>}
            {b.actual_end && <p>Returned {fleetDateTime(b.actual_end)}</p>}
            {b.remarks && <p className="break-words">{b.remarks}</p>}
            {b.destinations?.map((s, i) => (
              <p key={i} className="break-words">
                {i + 1}. {s.destination}
              </p>
            ))}
            {b.tasks?.map((t) => (
              <p key={t.id}>{t.title}</p>
            ))}
            <div className="flex flex-wrap gap-2">
              {b.status === "reserved" && (
                <>
                  <Button
                    disabled={Date.now() < Date.parse(b.starts_at)}
                    onClick={() => setAction("start")}
                  >
                    Start Trip
                  </Button>
                  <Button variant="outline" onClick={() => setAction("cancel")}>
                    Cancel Booking
                  </Button>
                  {me.isAdmin && Date.now() < Date.parse(b.starts_at) && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setAction("reschedule");
                        setRescheduleVehicle(b.vehicle_id);
                        setCustom("");
                        setEnd("");
                        setRescheduleStart("");
                      }}
                    >
                      Reschedule / Reassign
                    </Button>
                  )}
                </>
              )}
              {["in_use", "overdue"].includes(b.status) && (
                <>
                  <Button onClick={() => setAction("complete")}>Complete Trip</Button>
                  <Button variant="outline" onClick={() => setAction("extend")}>
                    Extend Trip
                  </Button>
                </>
              )}
            </div>
            {action && (
              <form onSubmit={submit} className="grid gap-2 rounded-lg border p-3">
                <p className="font-medium capitalize">{action} reservation</p>
                {action === "cancel" && (
                  <>
                    <select
                      className={compactSelect}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    >
                      {cancellationReasons.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                    {reason === "Other" && (
                      <Input
                        required
                        value={custom}
                        onChange={(e) => setCustom(e.target.value)}
                        placeholder="Reason"
                      />
                    )}
                  </>
                )}
                {action === "reschedule" && (
                  <>
                    <FormField label="Vehicle">
                      <select
                        required
                        className={compactSelect}
                        value={rescheduleVehicle}
                        onChange={(e) => setRescheduleVehicle(e.target.value)}
                      >
                        {fleet.data?.map((v) => (
                          <option value={v.id} key={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <FormField label="New departure (Dhaka)">
                      <Input
                        type="datetime-local"
                        required
                        value={rescheduleStart}
                        onChange={(e) => setRescheduleStart(e.target.value)}
                      />
                    </FormField>
                    <FormField label="New return (Dhaka)">
                      <Input
                        type="datetime-local"
                        required
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    </FormField>
                    <FormField label="Reason">
                      <Input required value={custom} onChange={(e) => setCustom(e.target.value)} />
                    </FormField>
                  </>
                )}
                {action === "extend" && (
                  <FormField label="New return time (Dhaka)">
                    <Input
                      type="datetime-local"
                      required
                      value={end}
                      onChange={(e) => setEnd(e.target.value)}
                    />
                  </FormField>
                )}
                {action === "complete" && (
                  <Input
                    placeholder="Completion remarks (optional)"
                    value={remark}
                    onChange={(e) => setRemark(e.target.value)}
                  />
                )}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setAction("")}>
                    Back
                  </Button>
                  <Button disabled={save.isPending}>Confirm</Button>
                </div>
              </form>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
function BasicBooking({ b, open }: { b: FleetBooking; open: (id: string) => void }) {
  return (
    <button
      type="button"
      disabled={!b.can_manage}
      onClick={() => open(b.id)}
      className="flex w-full min-w-0 flex-wrap items-center justify-between gap-1 rounded-md border px-2 py-2 text-left text-sm enabled:hover:bg-muted"
    >
      <span className="min-w-0 break-words font-medium">{b.holder_name}</span>
      <Status status={b.status} />
      <span className="w-full text-xs text-muted-foreground">
        {fleetDateTime(b.starts_at)} – {fleetDateTime(b.ends_at)}
      </span>
    </button>
  );
}
function VehicleInfo({
  v,
  book,
  open,
}: {
  v: FleetVehicle;
  book: () => void;
  open: (id: string) => void;
}) {
  const today = useQuery(fleetTodayOptions());
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex gap-3">
        <Car className="size-10 shrink-0 rounded-lg bg-muted p-2" />
        <div className="min-w-0">
          <h3 className="break-words font-semibold">{v.name}</h3>
          <p className="text-sm text-muted-foreground">
            {v.registration} · {v.manufacturer} {v.model}
          </p>
          <Status status={v.status} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <div>Capacity: {v.capacity}</div>
        <div>Driver: {v.driver_name ?? "Unassigned"}</div>
        {v.driver_phone && <div>Phone: {v.driver_phone}</div>}
        <div>Buffer: {v.buffer_minutes} min</div>
        {v.next_available && (
          <div className="col-span-2">Estimated release: {fleetDateTime(v.next_available)}</div>
        )}
      </div>
      {v.current_booking && <BasicBooking b={v.current_booking} open={open} />}{" "}
      {v.next_booking && (
        <div>
          <p className="mb-1 text-xs font-medium">Next reservation</p>
          <BasicBooking b={v.next_booking} open={open} />
        </div>
      )}
      <h4 className="text-sm font-medium">Today's schedule</h4>
      {today.data
        ?.filter((b) => b.vehicle_id === v.id)
        .map((b) => (
          <BasicBooking key={b.id} b={b} open={open} />
        ))}
      {!today.data?.some((b) => b.vehicle_id === v.id) && (
        <p className="text-sm text-muted-foreground">No reservations today.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={book}>Book Vehicle</Button>
        <Button variant="outline" asChild>
          <Link to="/vehicles">View Schedule</Link>
        </Button>
      </div>
    </div>
  );
}
export function VehicleMapIcons({ mobile = false }: { mobile?: boolean }) {
  const q = useQuery(fleetAvailabilityOptions);
  const [selected, setSelected] = useState<string | null>(null);
  const [book, setBook] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const v = q.data?.find((x) => x.id === selected);
  if (!q.data?.length) return null;
  return (
    <div
      className={
        mobile
          ? "min-w-0"
          : "hidden min-w-0 flex-wrap items-center gap-1 border-l pl-2 map-wide:flex"
      }
    >
      {mobile && <h3 className="mb-2 text-sm font-medium">Vehicles</h3>}
      <div className="flex min-w-0 flex-wrap gap-1">
        {q.data.map((x) => (
          <button
            type="button"
            key={x.id}
            aria-label={x.name + " · " + fleetStates[x.status]}
            title={
              x.name +
              " · " +
              fleetStates[x.status] +
              (x.next_booking ? " · Next " + fleetTime(x.next_booking.starts_at) : "")
            }
            onClick={() => setSelected(x.id)}
            className="flex min-h-11 w-[3.25rem] flex-col items-center justify-center rounded-md p-1 hover:bg-muted"
          >
            <span className="relative">
              <Car className="size-6" />
              <span
                className={
                  "absolute -right-1 -top-0.5 size-2.5 rounded-full border border-background " +
                  fleetColours[x.status]
                }
              />
            </span>
            <span className="w-full truncate text-center text-[10px]">{x.name}</span>
          </button>
        ))}
      </div>
      <Dialog open={!!v} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Vehicle availability</DialogTitle>
            <DialogDescription>Company fleet schedule</DialogDescription>
          </DialogHeader>
          <select
            aria-label="Select vehicle"
            className={compactSelect}
            value={selected ?? ""}
            onChange={(e) => setSelected(e.target.value)}
          >
            {q.data.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
          {v && <VehicleInfo v={v} book={() => setBook(v.id)} open={setDetail} />}
        </DialogContent>
      </Dialog>
      {book && <VehicleBookingForm vehicle={book} close={() => setBook(null)} />}{" "}
      {detail && <BookingDetail id={detail} close={() => setDetail(null)} />}
    </div>
  );
}
type DirectoryRecord = {
  id: string;
  name: string;
  vehicle_type?: string;
  driver_id?: string;
  vehicle_id?: string;
  status?: string;
  licence_expiry?: string;
  registration?: string;
  kind?: string;
  starts_at?: string;
  ends_at?: string;
  reason?: string;
  [key: string]: unknown;
};
type FleetDirectory = {
  vehicles: DirectoryRecord[];
  drivers: DirectoryRecord[];
  blocks: DirectoryRecord[];
  settings: { buffer_minutes: number; grace_minutes: number };
};
function DirectoryEditor({
  kind,
  record,
  drivers,
  vehicles,
  close,
}: {
  kind: "vehicle" | "driver" | "block" | "settings";
  record?: DirectoryRecord;
  drivers: DirectoryRecord[];
  vehicles: DirectoryRecord[];
  close: () => void;
}) {
  const save = useFleetAction(close);
  const fields = (names: string[]) =>
    names.map((name) => (
      <FormField key={name} label={name.replaceAll("_", " ")}>
        <Input
          name={name}
          defaultValue={String(record?.[name] ?? "")}
          required={["name", "registration"].includes(name)}
          maxLength={name === "remarks" ? 2000 : 160}
        />
      </FormField>
    ));
  const number = (name: string, min: number, max: number, required = false) => (
    <FormField label={name.replaceAll("_", " ")}>
      <Input
        name={name}
        type="number"
        min={min}
        max={max}
        required={required}
        defaultValue={String(record?.[name] ?? "")}
      />
    </FormField>
  );
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (save.isPending) return;
    const data: Record<string, unknown> = Object.fromEntries(new FormData(e.currentTarget));
    if (kind === "block") {
      data["starts_at"] = String(data["starts_at"]) + ":00+06:00";
      data["ends_at"] = String(data["ends_at"]) + ":00+06:00";
      if (data["resource"] === "driver") data["vehicle_id"] = "";
      else data["driver_id"] = "";
    }
    save.mutate({
      name:
        kind === "vehicle"
          ? "crm_vehicle_save"
          : kind === "driver"
            ? "crm_vehicle_save_driver"
            : kind === "block"
              ? "crm_vehicle_block"
              : "crm_vehicle_settings_save",
      args: {
        ...(["vehicle", "driver"].includes(kind) ? { _id: record?.id ?? null } : {}),
        _data: data,
      },
    });
  }
  const [resource, setResource] = useState("vehicle");
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && close()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {kind === "settings"
              ? "Booking settings"
              : kind === "block"
                ? "Schedule unavailable period"
                : (record ? "Edit " : "Add ") + kind}
          </DialogTitle>
          <DialogDescription>Fleet administration</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={submit}>
          {kind === "vehicle" && (
            <>
              {fields(["name", "registration", "manufacturer", "model", "colour"])}
              <FormField label="Vehicle type">
                <select
                  className={compactSelect}
                  name="vehicle_type"
                  defaultValue={String(record?.vehicle_type ?? "Sedan")}
                >
                  {["Sedan", "SUV", "Hatchback", "Microbus", "MPV", "Pickup", "Van", "Other"].map(
                    (x) => (
                      <option key={x}>{x}</option>
                    ),
                  )}
                </select>
              </FormField>
              {number("year", 1900, 2100)}
              {number("capacity", 1, 100, true)}
              <FormField label="Assigned driver">
                <select
                  className={compactSelect}
                  name="driver_id"
                  defaultValue={String(record?.driver_id ?? "")}
                >
                  <option value="">Unassigned</option>
                  {drivers
                    .filter((d) => d.status !== "archived")
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </FormField>
              {number("buffer_minutes", 0, 720)}
              {number("grace_minutes", 1, 720)}
            </>
          )}
          {kind === "driver" && (
            <>
              {fields(["name", "phone", "licence"])}
              <FormField label="Licence expiry">
                <Input
                  name="licence_expiry"
                  type="date"
                  defaultValue={String(record?.licence_expiry ?? "")}
                />
              </FormField>
            </>
          )}
          {["vehicle", "driver"].includes(kind) && (
            <>
              <FormField label="Status">
                <select
                  className={compactSelect}
                  name="status"
                  defaultValue={String(record?.status ?? "active")}
                >
                  <option value="active">Active</option>
                  <option value="unavailable">Unavailable</option>
                  <option value="archived">Archived</option>
                </select>
              </FormField>
              {fields(["remarks"])}
            </>
          )}
          {kind === "settings" && (
            <>
              {number("buffer_minutes", 0, 720, true)}
              {number("grace_minutes", 1, 720, true)}
              <p className="text-xs text-muted-foreground">
                Existing reservations retain their original settings.
              </p>
            </>
          )}
          {kind === "block" && (
            <>
              <FormField label="Resource">
                <select
                  className={compactSelect}
                  name="resource"
                  value={resource}
                  onChange={(e) => setResource(e.target.value)}
                >
                  <option value="vehicle">Vehicle</option>
                  <option value="driver">Driver</option>
                </select>
              </FormField>
              <FormField label={resource === "driver" ? "Driver" : "Vehicle"}>
                <select
                  className={compactSelect}
                  name={resource === "driver" ? "driver_id" : "vehicle_id"}
                  required
                >
                  <option value="">Choose</option>
                  {(resource === "driver" ? drivers : vehicles)
                    .filter((d) => d.status !== "archived")
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </FormField>
              <FormField label="Type">
                <select className={compactSelect} name="kind">
                  {[
                    "Routine servicing",
                    "Oil change",
                    "Mechanical repair",
                    "Tyre replacement",
                    "Vehicle inspection",
                    "Registration renewal",
                    "Cleaning",
                    "Other",
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Start (Dhaka)">
                <Input type="datetime-local" name="starts_at" required />
              </FormField>
              <FormField label="End (Dhaka)">
                <Input type="datetime-local" name="ends_at" required />
              </FormField>
              <FormField label="Reason">
                <Input name="reason" required maxLength={500} />
              </FormField>
              {fields(["remarks"])}
            </>
          )}
          <Button disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function ManageFleet() {
  const q = useQuery({
    queryKey: ["fleet", "management"],
    queryFn: () => crmRpc<FleetDirectory>("crm_vehicle_manage"),
  });
  const save = useFleetAction();
  const [editor, setEditor] = useState<{
    kind: "vehicle" | "driver" | "block" | "settings";
    record?: DirectoryRecord;
  } | null>(null);
  const data = q.data;
  if (q.isLoading) return <p>Loading fleet directory…</p>;
  if (!data) return <p className="text-destructive">{q.error?.message}</p>;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <section className={panel}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-medium">Vehicles</h2>
          <Button size="sm" onClick={() => setEditor({ kind: "vehicle" })}>
            Add Vehicle
          </Button>
        </div>
        {data.vehicles.map((v) => (
          <button
            key={v.id}
            className="flex w-full items-center justify-between gap-2 border-t py-2 text-left text-sm"
            onClick={() => setEditor({ kind: "vehicle", record: v })}
          >
            <span className="min-w-0 break-words">
              {v.name} · {String(v.registration)}
            </span>
            <span className="capitalize text-muted-foreground">{String(v.status)}</span>
          </button>
        ))}
      </section>
      <section className={panel}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-medium">Drivers</h2>
          <Button size="sm" onClick={() => setEditor({ kind: "driver" })}>
            Add Driver
          </Button>
        </div>
        {data.drivers.map((d) => (
          <button
            key={d.id}
            className="flex w-full items-center justify-between gap-2 border-t py-2 text-left text-sm"
            onClick={() => setEditor({ kind: "driver", record: d })}
          >
            <span>{d.name}</span>
            <span className="capitalize text-muted-foreground">{String(d.status)}</span>
          </button>
        ))}
      </section>
      <section className={panel}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">Maintenance</h2>
          <Button size="sm" onClick={() => setEditor({ kind: "block" })}>
            Schedule
          </Button>
        </div>
        {data.blocks.map((b) => (
          <div className="border-t py-2 text-sm" key={b.id}>
            <p>
              {String(b.kind)} ·{" "}
              {data.vehicles.find((v) => v.id === b.vehicle_id)?.name ??
                data.drivers.find((d) => d.id === b.driver_id)?.name}
            </p>
            <p>
              {fleetDateTime(String(b.starts_at))} – {fleetDateTime(String(b.ends_at))}
            </p>
            <p className="break-words text-muted-foreground">{String(b.reason)}</p>
            <Button
              size="sm"
              variant="outline"
              disabled={save.isPending}
              onClick={() => {
                if (window.confirm("Cancel this unavailable period?"))
                  save.mutate({ name: "crm_vehicle_cancel_block", args: { _id: b.id } });
              }}
            >
              Cancel period
            </Button>
          </div>
        ))}
      </section>
      <section className={panel}>
        <div className="flex justify-between">
          <h2 className="font-medium">Booking settings</h2>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setEditor({ kind: "settings", record: { id: "", name: "", ...data.settings } })
            }
          >
            Edit
          </Button>
        </div>
        <p className="mt-2 text-sm">Buffer: {data.settings.buffer_minutes} minutes</p>
        <p className="text-sm">Missed booking grace: {data.settings.grace_minutes} minutes</p>
      </section>
      {editor && (
        <DirectoryEditor
          {...editor}
          drivers={data.drivers}
          vehicles={data.vehicles}
          close={() => setEditor(null)}
        />
      )}
    </div>
  );
}
type UsageRow = { name: string; bookings: number; actual_hours: number };
type FleetHistory = {
  rows: FleetBooking[];
  count: number;
  summary: Record<string, number>;
  vehicle_usage?: UsageRow[];
  employee_usage?: UsageRow[];
  driver_usage?: UsageRow[];
};
function FleetHistoryView({ report, open }: { report: boolean; open: (id: string) => void }) {
  const { me, people } = useHolders();
  const vehicles = useQuery(fleetAvailabilityOptions);
  const teams = useTeams();
  const [filters, setFilters] = useState<Record<string, string>>(report ? {} : { employee: me.id });
  const [offset, setOffset] = useState(0);
  const [exporting, setExporting] = useState(false);
  const effective = {
    ...filters,
    from: filters["from"] ? filters["from"] + "T00:00:00+06:00" : "",
    to: filters["to"] ? shiftFleetDate(filters["to"], 1) + "T00:00:00+06:00" : "",
  };
  const q = useQuery({
    queryKey: ["fleet", "history", effective, offset],
    queryFn: () =>
      crmRpc<FleetHistory>("crm_vehicle_history", { _filters: effective, _offset: offset }),
    refetchInterval: 15000,
  });
  const set = (key: string, value: string) => {
    setFilters((p) => ({ ...p, [key]: value }));
    setOffset(0);
  };
  async function exportRows() {
    if (exporting) return;
    setExporting(true);
    try {
      const rows: Record<string, unknown>[] = [];
      for (let i = 0; ; i += 50) {
        const page = await crmRpc<FleetHistory>("crm_vehicle_history", {
          _filters: effective,
          _offset: i,
        });
        for (const b of page.rows)
          rows.push({
            Vehicle: b.vehicle_name,
            Employee: b.holder_name,
            Driver: b.driver_name,
            Purpose: b.purpose,
            Start: fleetDateTime(b.starts_at),
            Return: fleetDateTime(b.ends_at),
            Status: fleetStates[b.status],
            Hours: (Date.parse(b.ends_at) - Date.parse(b.starts_at)) / 3600000,
          });
        if (i + 50 >= page.count || !page.rows.length) break;
      }
      const url = URL.createObjectURL(
        new Blob([serializeSafeCsv(rows)], { type: "text/csv;charset=utf-8" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "simex-vehicle-usage.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      toast.error("Export failed");
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <FormField label="From">
          <Input
            type="date"
            value={filters["from"] ?? ""}
            onChange={(e) => set("from", e.target.value)}
          />
        </FormField>
        <FormField label="To">
          <Input
            type="date"
            value={filters["to"] ?? ""}
            onChange={(e) => set("to", e.target.value)}
          />
        </FormField>
        <FormField label="Vehicle">
          <select
            className={compactSelect}
            value={filters["vehicle"] ?? ""}
            onChange={(e) => set("vehicle", e.target.value)}
          >
            <option value="">All vehicles</option>
            {vehicles.data?.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Employee">
          <select
            className={compactSelect}
            value={filters["employee"] ?? ""}
            onChange={(e) => set("employee", e.target.value)}
          >
            <option value="">All authorized</option>
            <option value={me.id}>Myself</option>
            {people
              .filter((p) => p.id !== me.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {personName(p)}
                </option>
              ))}
          </select>
        </FormField>
        <FormField label="Status">
          <select
            className={compactSelect}
            value={filters["status"] ?? ""}
            onChange={(e) => set("status", e.target.value)}
          >
            <option value="">All statuses</option>
            {["reserved", "in_use", "overdue", "completed", "cancelled", "no_show"].map((s) => (
              <option key={s} value={s}>
                {fleetStates[s]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Purpose">
          <Input
            value={filters["purpose"] ?? ""}
            onChange={(e) => set("purpose", e.target.value)}
          />
        </FormField>
        <FormField label="Team">
          <select
            className={compactSelect}
            value={filters["team"] ?? ""}
            onChange={(e) => set("team", e.target.value)}
          >
            <option value="">All teams</option>
            {teams.data?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Driver">
          <select
            className={compactSelect}
            value={filters["driver"] ?? ""}
            onChange={(e) => set("driver", e.target.value)}
          >
            <option value="">All drivers</option>
            {Array.from(
              new Map(
                vehicles.data?.filter((v) => v.driver_id).map((v) => [v.driver_id, v.driver_name]),
              ).entries(),
            ).map(([id, name]) => (
              <option key={id} value={id ?? ""}>
                {name}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      {q.isLoading && <p>Loading reservations…</p>}
      {q.isError && <p className="text-destructive">{q.error.message}</p>}
      {q.data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm">{q.data.count} bookings</p>
            <Button variant="outline" size="sm" disabled={exporting} onClick={exportRows}>
              {exporting ? "Exporting…" : "Export CSV (Excel)"}
            </Button>
          </div>
          {report && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries(q.data.summary).map(([key, val]) => (
                <div key={key} className={panel}>
                  <p className="text-xs capitalize text-muted-foreground">
                    {key.replaceAll("_", " ")}
                  </p>
                  <p className="font-semibold">
                    {Number(val).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                  </p>
                </div>
              ))}
            </div>
          )}
          {report && (
            <div className="grid gap-2 lg:grid-cols-3">
              {(
                [
                  ["Vehicle usage", q.data.vehicle_usage],
                  ["Employee usage", q.data.employee_usage],
                  ["Driver usage", q.data.driver_usage],
                ] as const
              ).map(([label, rows]) => (
                <section key={label} className={panel}>
                  <h3 className="mb-2 text-sm font-medium">{label}</h3>
                  {rows?.map((r, i) => (
                    <div
                      key={i}
                      className="flex flex-wrap justify-between gap-1 border-t py-1.5 text-xs"
                    >
                      <span className="break-words">{r.name}</span>
                      <span>
                        {r.bookings} bookings ·{" "}
                        {Number(r.actual_hours).toLocaleString(undefined, {
                          maximumFractionDigits: 2,
                        })}{" "}
                        h
                      </span>
                    </div>
                  ))}
                  {!rows?.length && <p className="text-xs text-muted-foreground">No records</p>}
                </section>
              ))}
            </div>
          )}
          <div className="grid gap-2">
            {q.data.rows.map((b) => (
              <div key={b.id} className={panel}>
                <h3 className="mb-1 text-sm font-medium">
                  {b.vehicle_name} · {b.purpose}
                </h3>
                <BasicBooking b={b} open={open} />
              </div>
            ))}
            {!q.data.rows.length && (
              <p className="text-sm text-muted-foreground">No matching bookings.</p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              disabled={!offset}
              onClick={() => setOffset((o) => Math.max(0, o - 50))}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              disabled={offset + 50 >= q.data.count}
              onClick={() => setOffset((o) => o + 50)}
            >
              Next
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
function Calendar({
  vehicles,
  open,
  book,
}: {
  vehicles: FleetVehicle[];
  open: (id: string) => void;
  book: (id: string, date: string, start?: string) => void;
}) {
  const [date, setDate] = useState(fleetDate());
  const [view, setView] = useState("day"),
    [vehicle, setVehicle] = useState(""),
    [status, setStatus] = useState(""),
    [holder, setHolder] = useState("");
  const { people } = useHolders();
  const from = view === "month" ? date.slice(0, 7) + "-01" : date;
  const to =
    view === "month"
      ? fleetDate(new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 1, 6)))
      : shiftFleetDate(from, view === "week" ? 7 : 1);
  const q = useQuery(fleetCalendarOptions(from, to));
  const rows = (q.data ?? []).filter(
    (b) =>
      (!vehicle || b.vehicle_id === vehicle) &&
      (!status || b.status === status) &&
      (!holder || (b.can_manage && b.holder_id === holder)),
  );
  function move(n: number) {
    if (view === "month") {
      const d = new Date(date + "T12:00:00+06:00");
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + n);
      setDate(fleetDate(d));
    } else setDate(shiftFleetDate(date, n * (view === "week" ? 7 : 1)));
  }
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" aria-label="Previous" onClick={() => move(-1)}>
          <ChevronLeft />
        </Button>
        <Input
          aria-label="Calendar date"
          type="date"
          className="w-auto"
          value={date}
          onChange={(e) => e.target.value && setDate(e.target.value)}
        />
        <Button size="icon" variant="outline" aria-label="Next" onClick={() => move(1)}>
          <ChevronRight />
        </Button>
        <Button variant="outline" onClick={() => setDate(fleetDate())}>
          Today
        </Button>
        <select
          className={compactSelect + " w-auto"}
          aria-label="Calendar view"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          <option value="day">Daily</option>
          <option value="week">Weekly</option>
          <option value="month">Monthly</option>
        </select>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <select
          aria-label="Vehicle"
          className={compactSelect}
          value={vehicle}
          onChange={(e) => setVehicle(e.target.value)}
        >
          <option value="">All vehicles</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Status"
          className={compactSelect}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {Object.keys(fleetStates).map((s) => (
            <option key={s} value={s}>
              {fleetStates[s]}
            </option>
          ))}
        </select>
        <select
          aria-label="Employee"
          className={compactSelect}
          value={holder}
          onChange={(e) => setHolder(e.target.value)}
        >
          <option value="">All holders</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {personName(p)}
            </option>
          ))}
        </select>
      </div>
      {q.isLoading && <p>Loading schedule…</p>}
      {q.isError && <p className="text-destructive">{q.error.message}</p>}
      {vehicles
        .filter((v) => !vehicle || v.id === vehicle)
        .map((v) => (
          <section className={panel} key={v.id}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="font-medium">{v.name}</h3>
              <Button size="sm" variant="outline" onClick={() => book(v.id, date)}>
                Book Vehicle
              </Button>
            </div>
            {
              <div className="relative mb-2 hidden h-9 rounded-md bg-muted md:block">
                {Array.from(
                  {
                    length:
                      view === "day"
                        ? 12
                        : Math.round((Date.parse(to) - Date.parse(from)) / 86400000),
                  },
                  (_, i) => (
                    <button
                      key={i}
                      title={
                        view === "day"
                          ? fleetTime(date + "T" + String(i * 2).padStart(2, "0") + ":00:00+06:00")
                          : shiftFleetDate(from, i)
                      }
                      aria-label={
                        "Book at " +
                        (view === "day"
                          ? fleetTime(date + "T" + String(i * 2).padStart(2, "0") + ":00:00+06:00")
                          : shiftFleetDate(from, i))
                      }
                      onClick={() =>
                        view === "day"
                          ? book(v.id, date, String(i * 2).padStart(2, "0") + ":00")
                          : book(v.id, shiftFleetDate(from, i))
                      }
                      className="absolute inset-y-0 border-r border-background text-[10px] hover:bg-accent"
                      style={{
                        left:
                          (i /
                            (view === "day"
                              ? 12
                              : Math.round((Date.parse(to) - Date.parse(from)) / 86400000))) *
                            100 +
                          "%",
                        width:
                          100 /
                            (view === "day"
                              ? 12
                              : Math.round((Date.parse(to) - Date.parse(from)) / 86400000)) +
                          "%",
                      }}
                    >
                      {view === "day"
                        ? fleetTime(
                            date + "T" + String(i * 2).padStart(2, "0") + ":00:00+06:00",
                          ).replace(":00", "")
                        : shiftFleetDate(from, i).slice(8)}
                    </button>
                  ),
                )}
                {Date.now() >= Date.parse(from + "T00:00:00+06:00") &&
                  Date.now() < Date.parse(to + "T00:00:00+06:00") && (
                    <span
                      title="Current time"
                      className="pointer-events-none absolute inset-y-0 z-10 w-px bg-red-500"
                      style={{
                        left:
                          (100 * (Date.now() - Date.parse(from + "T00:00:00+06:00"))) /
                            (Date.parse(to + "T00:00:00+06:00") -
                              Date.parse(from + "T00:00:00+06:00")) +
                          "%",
                      }}
                    />
                  )}
                {rows
                  .filter(
                    (b) =>
                      b.vehicle_id === v.id &&
                      ["reserved", "in_use", "overdue", "unavailable"].includes(b.status),
                  )
                  .map((b) => {
                    const base = Date.parse(from + "T00:00:00+06:00"),
                      span = Date.parse(to + "T00:00:00+06:00") - base,
                      left = Math.max(0, ((Date.parse(b.starts_at) - base) / span) * 100),
                      right =
                        b.status === "overdue"
                          ? 100
                          : Math.min(100, ((Date.parse(b.ends_at) - base) / span) * 100);
                    return (
                      right > left && (
                        <button
                          key={b.id}
                          disabled={!b.can_manage}
                          title={
                            b.holder_name +
                            " · " +
                            fleetTime(b.starts_at) +
                            " – " +
                            fleetTime(b.ends_at)
                          }
                          onClick={() => open(b.id)}
                          className={
                            "absolute bottom-0.5 top-4 truncate rounded-sm px-1 text-left text-[10px] text-white " +
                            fleetColours[b.status]
                          }
                          style={{ left: left + "%", width: right - left + "%" }}
                        >
                          {b.holder_name}
                        </button>
                      )
                    );
                  })}
              </div>
            }
            <div className="grid gap-1">
              {rows
                .filter((b) => b.vehicle_id === v.id)
                .map((b) => (
                  <BasicBooking key={b.id} b={b} open={open} />
                ))}
              {!rows.some((b) => b.vehicle_id === v.id) && (
                <p className="text-xs text-muted-foreground">No reservations in this period.</p>
              )}
            </div>
          </section>
        ))}
    </div>
  );
}
export function VehicleWorkspace() {
  const me = useMe();
  const q = useQuery(fleetAvailabilityOptions);
  const today = useQuery(fleetTodayOptions());
  const [tab, setTab] = useState("overview"),
    [booking, setBooking] = useState<{
      id?: string | undefined;
      date?: string | undefined;
      start?: string | undefined;
    } | null>(null),
    [detail, setDetail] = useState<string | null>(null),
    [vehicle, setVehicle] = useState<string | null>(null);
  const vehicles = q.data ?? [];
  const selected = vehicles.find((v) => v.id === vehicle);
  const stats = [
    ["Active vehicles", vehicles.length],
    ["Available", vehicles.filter((v) => v.status === "available").length],
    ["Reserved", vehicles.filter((v) => v.status === "reserved").length],
    ["In use", vehicles.filter((v) => v.status === "in_use").length],
    [
      "Upcoming today",
      today.data?.filter((b) => b.status === "reserved" && Date.parse(b.starts_at) > Date.now())
        .length ?? 0,
    ],
    ["Overdue", vehicles.filter((v) => v.status === "overdue").length],
    ["Unavailable", vehicles.filter((v) => v.status === "unavailable").length],
  ];
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {[
            ["overview", "Overview"],
            ["calendar", "Booking Calendar"],
            ["mine", "My Bookings"],
            ["reports", "Usage Reports"],
            ...(me.isAdmin ? [["manage", "Manage Vehicles"]] : []),
          ].map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={tab === key ? "default" : "ghost"}
              onClick={() => setTab(key ?? "overview")}
            >
              {label}
            </Button>
          ))}
        </div>
        <Button onClick={() => setBooking({})}>
          <Plus className="size-4" />
          Book Vehicle
        </Button>
      </div>
      {q.isError && (
        <p className="rounded-md border p-3 text-sm text-destructive">
          Vehicle availability could not load. {q.error.message}
        </p>
      )}
      {tab === "overview" && (
        <>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-7">
            {stats.map(([label, value]) => (
              <div key={label} className={panel}>
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {vehicles.map((v) => (
              <button
                key={v.id}
                className={panel + " text-left hover:bg-muted/50"}
                onClick={() => setVehicle(v.id)}
              >
                <div className="flex gap-2">
                  <Car className="size-8 rounded bg-muted p-1" />
                  <div className="min-w-0">
                    <p className="break-words font-medium">{v.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {v.registration} · {v.driver_name ?? "Unassigned"}
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                  <Status status={v.status} />
                  {v.next_booking && (
                    <span className="text-xs">Next {fleetDateTime(v.next_booking.starts_at)}</span>
                  )}
                </div>
              </button>
            ))}
          </div>
          {!vehicles.length && !q.isLoading && !q.isError && (
            <p className="text-sm text-muted-foreground">No vehicles registered yet.</p>
          )}
          <section className={panel}>
            <h3 className="mb-2 font-medium">Today's schedule</h3>
            <div className="grid gap-2">
              {today.data?.map((b) => (
                <div key={b.id}>
                  <p className="text-sm">{b.vehicle_name}</p>
                  <BasicBooking b={b} open={setDetail} />
                </div>
              ))}
              {!today.data?.length && (
                <p className="text-sm text-muted-foreground">No reservations today.</p>
              )}
            </div>
          </section>
        </>
      )}
      {tab === "calendar" && (
        <Calendar
          vehicles={vehicles}
          open={setDetail}
          book={(id, date, start) => setBooking({ id, date, start })}
        />
      )}
      {tab === "mine" && <FleetHistoryView key="mine" report={false} open={setDetail} />}
      {tab === "reports" && <FleetHistoryView key="report" report open={setDetail} />}
      {tab === "manage" && me.isAdmin && <ManageFleet />}
      <Dialog open={!!selected} onOpenChange={(o) => !o && setVehicle(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Vehicle details</DialogTitle>
            <DialogDescription>Availability and schedule</DialogDescription>
          </DialogHeader>
          {selected && (
            <VehicleInfo
              v={selected}
              book={() => setBooking({ id: selected.id })}
              open={setDetail}
            />
          )}
        </DialogContent>
      </Dialog>
      {booking && (
        <VehicleBookingForm
          vehicle={booking.id}
          date={booking.date}
          start={booking.start}
          close={() => setBooking(null)}
        />
      )}
      {detail && <BookingDetail id={detail} close={() => setDetail(null)} />}
    </div>
  );
}
export function TaskVehicleLink({
  taskId,
  assignee,
  due,
}: {
  taskId: string;
  assignee: string | null;
  due: string | null;
}) {
  const existing = useQuery({
    queryKey: ["fleet", "task", taskId],
    queryFn: () => crmRpc<FleetBooking | null>("crm_vehicle_task_booking", { _task: taskId }),
  });
  const [selection, setSelection] = useState("");
  const [detail, setDetail] = useState(false);
  const save = useFleetAction();
  const date = due ? fleetDate(new Date(due)) : fleetDate();
  const calendar = useQuery({
    ...fleetCalendarOptions(date, shiftFleetDate(date, 1)),
    enabled: !!due && !!assignee && !existing.data && !existing.isLoading && !existing.isError,
  });
  const eligible =
    calendar.data?.filter(
      (b) =>
        b.can_manage &&
        b.holder_id === assignee &&
        ["reserved", "in_use"].includes(b.status) &&
        due &&
        Date.parse(due) >= Date.parse(b.starts_at) &&
        Date.parse(due) < Date.parse(b.ends_at),
    ) ?? [];
  if (existing.isError) return null;
  return (
    <div className="grid gap-2 rounded-md border p-2 text-sm">
      <h4 className="font-medium">Vehicle reservation</h4>
      {existing.data ? (
        <>
          <button
            type="button"
            className="text-left text-primary hover:underline"
            onClick={() => setDetail(true)}
          >
            {existing.data.vehicle_name} · {fleetStates[existing.data.status]}
          </button>
          {detail && <BookingDetail id={existing.data.id} close={() => setDetail(false)} />}
        </>
      ) : (
        <>
          <select
            className={compactSelect}
            aria-label="Link existing vehicle booking"
            value={selection}
            onChange={(e) => setSelection(e.target.value)}
          >
            <option value="">Choose existing booking</option>
            {eligible.map((b) => (
              <option value={b.id} key={b.id}>
                {b.vehicle_name} · {fleetTime(b.starts_at)} – {fleetTime(b.ends_at)}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!selection || save.isPending}
            onClick={() =>
              save.mutate({
                name: "crm_vehicle_link_task",
                args: { _id: selection, _task: taskId },
              })
            }
          >
            Link booking
          </Button>
        </>
      )}
    </div>
  );
}
