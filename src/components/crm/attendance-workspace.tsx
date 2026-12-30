import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Clock, LogIn, LogOut, MapPin } from "lucide-react";
import { useMe } from "@/hooks/use-me";
import { usePeopleMap, useTeamsMap, personName } from "@/hooks/use-directory";
import { useTrackingSettings } from "@/hooks/use-location-sharing";
import { crmRpc, crmTable, dhakaDate, dhakaTime } from "@/lib/customer-workflows";
import {
  attendanceOverviewOptions,
  attendanceShiftDate,
  attendanceStateLabel,
  dateOffset,
  elapsedAttendance,
  manualReasons,
  officeSettingsOptions,
  presenceLabel,
  sourceLabel,
  type AttendancePerson,
  type AttendanceSession,
  type OfficeSettings,
} from "@/lib/office-attendance";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { FormField, compactSelect } from "./customer-workspace";
import { PersonIdentity } from "./person-avatar";
import { Empty } from "./common";
import { attendanceTime } from "@/lib/feature-data";
import { getPositionAsync } from "@/lib/geolocation";

const tz = "Asia/Dhaka";
const time = (value: string | null | undefined) => (value ? attendanceTime(value, tz) : "—");
const human = (s: string) => s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const dateInput = (iso: string | null | undefined) =>
  iso ? new Date(Date.parse(iso) + 21600000).toISOString().slice(0, 16) : "";
const toStamp = (input: string) => (input ? new Date(input + "+06:00").toISOString() : null);
const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function AttendanceWorkspace() {
  const me = useMe(),
    qc = useQueryClient(),
    people = usePeopleMap(),
    teams = useTeamsMap();
  const schedule = useTrackingSettings();
  const office = useQuery(officeSettingsOptions(me.profile.organization_id));
  const today = attendanceShiftDate(schedule.data, new Date(), office.data);
  const personal = useQuery(attendanceOverviewOptions(me.profile.organization_id, me.id, today));
  const [companyDay, setCompanyDay] = useState("");
  const selectedDay = companyDay || today;
  const overview = useQuery({
    ...attendanceOverviewOptions(me.profile.organization_id, me.id, selectedDay),
    enabled: me.isAdmin || me.isManager,
  });
  const self = personal.data?.rows.find((r) => r.user_id === me.id);
  const [manual, setManual] = useState<{
    action: "in" | "out";
    session: string | null;
    request: string;
  } | null>(null);
  const [correction, setCorrection] = useState<{ row: AttendancePerson; day: string } | null>(null);
  const [person, setPerson] = useState("all"),
    [manager, setManager] = useState("all"),
    [team, setTeam] = useState("all"),
    [status, setStatus] = useState("all");
  const [historyPreset, setHistoryPreset] = useState("month");
  const [customFrom, setCustomFrom] = useState(today.slice(0, 7) + "-01"),
    [customTo, setCustomTo] = useState(today);
  const [historyFilter, setHistoryFilter] = useState("all");
  const month = today.slice(0, 7) + "-01",
    previousEnd = dateOffset(month, -1);
  const range =
    historyPreset === "today"
      ? [today, today]
      : historyPreset === "week"
        ? [dateOffset(today, -6), today]
        : historyPreset === "previous"
          ? [previousEnd.slice(0, 7) + "-01", previousEnd]
          : historyPreset === "custom"
            ? [customFrom, customTo]
            : [month, today];
  const validRange =
    !!range[0] &&
    !!range[1] &&
    range[0] <= range[1] &&
    Date.parse(range[1]) - Date.parse(range[0]) <= 366 * 86400000;
  const history = useQuery({
    queryKey: ["attendance", "history", me.profile.organization_id, me.id, ...range],
    enabled: validRange,
    refetchInterval: 30000,
    queryFn: async ({ signal }) => {
      const rows: AttendanceSession[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await crmTable("attendance_sessions")
          .select(
            "id,user_id,team_id,attendance_date,checked_in_at,checked_out_at,classification,check_in_source,check_out_source,check_in_reason,check_out_reason,check_in_notes,check_out_notes,correction_count",
          )
          .eq("user_id", me.id)
          .gte("attendance_date", range[0]!)
          .lte("attendance_date", range[1]!)
          .order("attendance_date", { ascending: false })
          .order("id")
          .range(offset, offset + 499)
          .abortSignal(signal);
        if (error) throw error;
        rows.push(...(data as AttendanceSession[]));
        if (data.length < 500) break;
      }
      return rows;
    },
  });
  const priorOpen = useQuery({
    queryKey: ["attendance", "prior-open", me.id, today],
    queryFn: async ({ signal }) => {
      const { data, error } = await crmTable("attendance_sessions")
        .select(
          "id,user_id,team_id,attendance_date,checked_in_at,checked_out_at,classification,check_in_source,check_out_source,correction_count",
        )
        .eq("user_id", me.id)
        .lt("attendance_date", today)
        .is("checked_out_at", null)
        .order("attendance_date", { ascending: false })
        .limit(10)
        .abortSignal(signal);
      if (error) throw error;
      return data as AttendanceSession[];
    },
  });
  const canManual = office.isSuccess && office.data.manual_enabled && !!self;
  const begin = (action: "in" | "out", session: string | null) =>
    setManual({ action, session, request: crypto.randomUUID() });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["attendance"] });
  const roster = (overview.data?.rows ?? []) as (AttendancePerson & {
    manager_id?: string | null;
  })[];
  const scoped = roster.filter(
    (r) =>
      (person === "all" || r.user_id === person) &&
      (manager === "all" || r.manager_id === manager) &&
      (team === "all" || r.team_id === team),
  );
  const shown = scoped.filter(
    (r) =>
      status === "all" ||
      r.state === status ||
      r.classification === status ||
      (status === "manual" &&
        (r.session?.check_in_source === "manual" || r.session?.check_out_source === "manual")),
  );
  const stats = [
    ["Eligible", scoped.filter((r) => r.eligible).length],
    [
      "Checked in",
      scoped.filter((r) => r.state === "checked_in" || r.state === "awaiting_manual_checkout")
        .length,
    ],
    ["Present", scoped.filter((r) => r.classification === "present").length],
    ["Late", scoped.filter((r) => r.classification === "late").length],
    ["Absent", scoped.filter((r) => r.classification === "absent").length],
    ["Checked out", scoped.filter((r) => r.state === "checked_out").length],
    ["Missing checkout", scoped.filter((r) => r.state === "missing_checkout").length],
  ] as const;
  const historicalRows = (history.data ?? []).filter(
    (r) =>
      historyFilter === "all" ||
      historyFilter === (r.classification ?? "legacy") ||
      (historyFilter === "manual" &&
        (r.check_in_source === "manual" || r.check_out_source === "manual")) ||
      (historyFilter === "missing_checkout" && !r.checked_out_at && r.attendance_date < today),
  );
  // Missing days are explicitly inferred from current schedule, not fabricated attendance records.
  const missingDays: string[] = [];
  if (validRange && history.isSuccess && schedule.data && office.isSuccess) {
    const recorded = new Set(history.data.map((r) => r.attendance_date));
    for (let day = range[0]!; day <= range[1]! && day <= today; day = dateOffset(day, 1)) {
      if (recorded.has(day)) continue;
      const holiday =
        !schedule.data.working_days.includes(new Date(day + "T00:00:00Z").getUTCDay()) ||
        office.data.holidays.includes(day);
      if (
        (holiday && (historyFilter === "all" || historyFilter === "holiday")) ||
        (!holiday && day < today && (historyFilter === "all" || historyFilter === "absent"))
      )
        missingDays.push(day);
    }
  }
  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold">
            <Clock className="size-5 text-primary" />
            My Attendance
          </h2>
          <span className="text-xs text-muted-foreground">{today}</span>
        </div>
        {office.isError || personal.isError ? (
          <p role="alert" className="text-sm text-destructive">
            Attendance could not be loaded. Check the connection or confirm the office attendance
            migration is installed.{" "}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void office.refetch();
                void personal.refetch();
              }}
            >
              Retry
            </Button>
          </p>
        ) : !self ? (
          <p role="status">Loading attendance…</p>
        ) : (
          <>
            <div className="rounded-lg bg-muted/60 p-3">
              <p className="font-medium">{attendanceStateLabel(self)}</p>
              <p className="text-sm text-muted-foreground">
                {human(self.classification)} · {presenceLabel[self.presence]}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label="Check in" value={time(self.session?.checked_in_at)} />
              <Metric label="Check out" value={time(self.session?.checked_out_at)} />
              <Metric
                label="Duration"
                value={self.session ? elapsedAttendance(self.session) : "—"}
              />
              <Metric label="Source" value={sourceLabel(self.session?.check_in_source)} />
            </div>
            <p className="text-sm text-muted-foreground">
              Office schedule:{" "}
              {schedule.data
                ? `${clock(schedule.data.starts_at)} – ${clock(schedule.data.ends_at)}`
                : "Not configured"}{" "}
              · Asia/Dhaka
            </p>
            {!office.data?.enabled || !office.data?.territory_id ? (
              <p className="text-sm">
                Automatic attendance is not configured. Use manual attendance.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Automatic detection requires authorized sharing and a fresh reliable GPS fix.
                Extended detection: {office.data.early_minutes} min before /{" "}
                {office.data.late_minutes} min after work. Browser suspension may interrupt
                detection; use manual fallback.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button disabled={!canManual || !!self.session} onClick={() => begin("in", null)}>
                <LogIn />
                Manual Check In
              </Button>
              <Button
                disabled={!canManual || !self.session || !!self.session.checked_out_at}
                variant="outline"
                onClick={() => begin("out", self.session!.id)}
              >
                <LogOut />
                Manual Check Out
              </Button>
            </div>
            {!office.data?.manual_enabled && (
              <p className="text-sm text-muted-foreground">
                Manual attendance is disabled by an administrator.
              </p>
            )}
            {priorOpen.data?.map((row) => (
              <article
                key={row.id}
                className="rounded-md border p-3 flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span>
                  Missing checkout · {row.attendance_date} · {time(row.checked_in_at)}
                </span>
                {Date.now() - Date.parse(row.checked_in_at) < 86400000 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canManual}
                    onClick={() => begin("out", row.id)}
                  >
                    Check out earlier session
                  </Button>
                ) : (
                  <span className="text-muted-foreground">Request historical correction</span>
                )}
              </article>
            ))}
          </>
        )}
      </section>
      {(me.isAdmin || me.isManager) && (
        <section className="space-y-3">
          <h2 className="font-semibold">Attendance overview</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
            {stats.map(([label, value]) => (
              <div key={label} className="rounded-lg border p-3">
                <Metric label={label} value={String(value)} />
              </div>
            ))}
          </div>
          <div className="grid gap-2 grid-cols-1 sm:grid-cols-2 lg:grid-cols-5">
            <FormField label="Date">
              <Input
                type="date"
                max={today > dhakaDate() ? today : dhakaDate()}
                value={selectedDay}
                onChange={(e) => setCompanyDay(e.target.value)}
              />
            </FormField>
            <Filter
              label="Member"
              value={person}
              change={setPerson}
              options={roster.map((r) => [r.user_id, r.name])}
            />
            <Filter
              label="Manager"
              value={manager}
              change={setManager}
              options={roster.filter((r) => r.role === "manager").map((r) => [r.user_id, r.name])}
            />
            <Filter
              label="Team"
              value={team}
              change={setTeam}
              options={[...teams].map(([id, t]) => [id, t.name])}
            />
            <Filter
              label="Status"
              value={status}
              change={setStatus}
              options={[
                "present",
                "late",
                "absent",
                "holiday",
                "checked_in",
                "checked_out",
                "missing_checkout",
                "awaiting_manual_checkout",
                "manual",
              ].map((x) => [x, human(x)])}
            />
          </div>
          {overview.isError ? (
            <p role="alert">
              Overview unavailable.{" "}
              <Button variant="outline" size="sm" onClick={() => void overview.refetch()}>
                Retry
              </Button>
            </p>
          ) : overview.isPending ? (
            <p>Loading overview…</p>
          ) : shown.length === 0 ? (
            <Empty title="No matching members" />
          ) : (
            shown.map((r) => (
              <article
                key={r.user_id}
                className="rounded-lg border bg-card p-3 grid grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))_auto] gap-3"
              >
                <div className="col-span-2 lg:col-span-1 min-w-0">
                  <PersonIdentity person={people.get(r.user_id)} />
                  <p className="text-xs text-muted-foreground">
                    {r.name} · {human(r.role)} · {teams.get(r.team_id ?? "")?.name ?? "No team"}
                  </p>
                </div>
                <Metric
                  label="Check in / out"
                  value={`${time(r.session?.checked_in_at)} / ${time(r.session?.checked_out_at)}`}
                />
                <Metric label={human(r.classification)} value={attendanceStateLabel(r)} />
                <Metric
                  label={presenceLabel[r.presence]}
                  value={
                    r.session
                      ? elapsedAttendance(r.session, Date.now(), selectedDay === today)
                      : "—"
                  }
                />
                {(me.isAdmin || r.user_id !== me.id) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCorrection({ row: r, day: selectedDay })}
                  >
                    Correct
                  </Button>
                )}
              </article>
            ))
          )}
        </section>
      )}
      <section className="space-y-3">
        <h2 className="font-semibold">My attendance history</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <FormField label="Period">
            <select
              className={compactSelect}
              value={historyPreset}
              onChange={(e) => setHistoryPreset(e.target.value)}
            >
              {[
                ["today", "Today"],
                ["week", "Last 7 days"],
                ["month", "This month"],
                ["previous", "Previous month"],
                ["custom", "Custom range"],
              ].map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </FormField>
          <Filter
            label="Status"
            value={historyFilter}
            change={setHistoryFilter}
            options={["present", "late", "absent", "holiday", "missing_checkout", "manual"].map(
              (x) => [x, human(x)],
            )}
          />
          {historyPreset === "custom" && (
            <>
              <FormField label="From">
                <Input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                />
              </FormField>
              <FormField label="To">
                <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
              </FormField>
            </>
          )}
        </div>
        {!validRange ? (
          <p>Select a valid range of at most one year.</p>
        ) : history.isError ? (
          <p role="alert">History unavailable.</p>
        ) : history.isPending ? (
          <p>Loading history…</p>
        ) : (
          <div className="space-y-2">
            {historicalRows.map((r) => (
              <article
                key={r.id}
                className="border rounded-lg p-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm"
              >
                <Metric
                  label={r.attendance_date}
                  value={
                    !r.checked_out_at && r.attendance_date < today
                      ? "Missing checkout"
                      : human(r.classification ?? "legacy")
                  }
                />
                <Metric
                  label="Check in / out"
                  value={`${time(r.checked_in_at)} / ${time(r.checked_out_at)}`}
                />
                <Metric
                  label="Duration"
                  value={elapsedAttendance(r, Date.now(), r.attendance_date === today)}
                />
                <Metric
                  label="Source"
                  value={`${sourceLabel(r.check_in_source)} / ${sourceLabel(r.check_out_source)}`}
                />
                {(r.check_in_reason || r.check_out_reason) && (
                  <p className="col-span-2 text-xs">
                    Reason: {[r.check_in_reason, r.check_out_reason].filter(Boolean).join(" · ")}
                  </p>
                )}
                {!!r.correction_count && <CorrectionHistory id={r.id} count={r.correction_count} />}
              </article>
            ))}
            {missingDays
              .sort()
              .reverse()
              .map((day) => (
                <div key={day} className="rounded-lg border p-3 text-sm flex justify-between">
                  <span>{day}</span>
                  <span>
                    {office.data?.holidays.includes(day) ||
                    !schedule.data?.working_days.includes(new Date(day + "T00:00:00Z").getUTCDay())
                      ? "Holiday"
                      : "No attendance recorded"}
                  </span>
                </div>
              ))}
            {!historicalRows.length && !missingDays.length && (
              <Empty title="No attendance records" />
            )}
            {!!missingDays.length && (
              <p className="text-xs text-muted-foreground">
                Days without records are shown using the current schedule; historical schedule
                changes are not reconstructed.
              </p>
            )}
          </div>
        )}
      </section>
      {manual && (
        <ManualDialog
          action={manual.action}
          session={manual.session}
          request={manual.request}
          onClose={() => setManual(null)}
          onSaved={refresh}
        />
      )}
      {correction && (
        <CorrectionDialog
          row={correction.row}
          day={correction.day}
          close={() => setCorrection(null)}
          saved={refresh}
        />
      )}
    </div>
  );
}
function clock(s: string) {
  const [h, m] = s.split(":").map(Number);
  return `${(h ?? 0) % 12 || 12}:${String(m ?? 0).padStart(2, "0")} ${(h ?? 0) >= 12 ? "PM" : "AM"}`;
}
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-muted-foreground break-words">{label}</p>
      <p className="text-sm font-medium break-words">{value}</p>
    </div>
  );
}
function Filter({
  label,
  value,
  change,
  options,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  options: string[][];
}) {
  return (
    <FormField label={label}>
      <select className={compactSelect} value={value} onChange={(e) => change(e.target.value)}>
        <option value="all">All</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </FormField>
  );
}
function ManualDialog({
  action,
  session,
  request,
  onClose,
  onSaved,
}: {
  action: "in" | "out";
  session: string | null;
  request: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [reason, setReason] = useState(""),
    [notes, setNotes] = useState(""),
    [pos, setPos] = useState<GeolocationPosition | null>(null),
    [busy, setBusy] = useState(false),
    [locating, setLocating] = useState(false),
    [error, setError] = useState("");
  async function locate() {
    setLocating(true);
    setError("");
    try {
      setPos(await getPositionAsync());
    } catch {
      setReason("GPS unavailable");
      setError("Location unavailable. You may continue manually.");
    } finally {
      setLocating(false);
    }
  }
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await crmRpc("crm_manual_attendance", {
        _action: action,
        _request: request,
        _session: session,
        _reason: reason || null,
        _notes: notes || null,
        ...(pos
          ? {
              _lat: pos.coords.latitude,
              _lng: pos.coords.longitude,
              _accuracy: pos.coords.accuracy,
              _observed: new Date(pos.timestamp).toISOString(),
            }
          : {}),
      });
      toast.success(action === "in" ? "Checked in" : "Checked out");
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>Manual check {action}</DialogTitle>
        <DialogDescription>
          Recorded at server time. Outside the office or without a reliable location, select a
          reason. Location sharing is not required.
        </DialogDescription>
        <Button variant="outline" disabled={locating || busy} onClick={() => void locate()}>
          <MapPin />
          {locating
            ? "Finding location…"
            : pos
              ? "Location acquired · Retry"
              : "Check current office location (optional)"}
        </Button>
        <FormField label="Reason (if outside or unavailable)">
          <select
            className={compactSelect}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            <option value="">Inside office / verify automatically</option>
            {manualReasons.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </FormField>
        <FormField label="Notes">
          <Textarea
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            required={reason === "Other"}
          />
        </FormField>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy || locating || (reason === "Other" && !notes.trim())}
            onClick={() => void submit()}
          >
            {busy ? "Saving…" : `Confirm check ${action}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
function CorrectionDialog({
  row,
  day,
  close,
  saved,
}: {
  row: AttendancePerson;
  day: string;
  close: () => void;
  saved: () => void;
}) {
  const [arrival, setArrival] = useState(dateInput(row.session?.checked_in_at)),
    [departure, setDeparture] = useState(dateInput(row.session?.checked_out_at)),
    [classification, setClassification] = useState(row.session?.classification ?? "present"),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      await crmRpc("crm_correct_attendance", {
        _user: row.user_id,
        _day: day,
        _session: row.session?.id ?? null,
        _in: toStamp(arrival),
        _out: toStamp(departure),
        _classification: classification,
        _reason: reason,
      });
      toast.success("Correction recorded");
      saved();
      close();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>Correct attendance</DialogTitle>
        <DialogDescription>
          {row.name} · {day} · Asia/Dhaka. Original values and reason are retained in the audit log.
        </DialogDescription>
        <FormField label="Check in">
          <Input
            type="datetime-local"
            value={arrival}
            onChange={(e) => setArrival(e.target.value)}
          />
        </FormField>
        <FormField label="Check out (optional)">
          <Input
            type="datetime-local"
            value={departure}
            onChange={(e) => setDeparture(e.target.value)}
          />
        </FormField>
        <FormField label="Classification">
          <select
            className={compactSelect}
            value={classification}
            onChange={(e) => setClassification(e.target.value)}
          >
            {["present", "late", "holiday", "absent"].map((x) => (
              <option key={x} value={x}>
                {human(x)}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Correction reason">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
        </FormField>
        <Button disabled={busy || !arrival || !reason.trim()} onClick={() => void submit()}>
          Save correction
        </Button>
      </DialogContent>
    </Dialog>
  );
}
function CorrectionHistory({ id, count }: { id: string; count: number }) {
  const [open, setOpen] = useState(false),
    people = usePeopleMap();
  const q = useQuery({
    queryKey: ["attendance", "corrections", id],
    enabled: open,
    queryFn: ({ signal }) =>
      crmRpc<
        {
          at: string;
          actor_id: string;
          before: Record<string, unknown> | null;
          after: Record<string, unknown>;
        }[]
      >("crm_attendance_corrections", { _session: id }, signal),
  });
  return (
    <details className="col-span-full text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">{count} correction(s)</summary>
      {q.isError ? (
        <p>History unavailable.</p>
      ) : (
        q.data?.map((r, i) => (
          <p key={i} className="mt-2 break-words">
            {dhakaTime(r.at, true)} · {personName(people.get(r.actor_id))} ·{" "}
            {String(r.after["reason"] ?? "")} · {time(r.before?.["check_in"] as string)} →{" "}
            {time(r.after["check_in"] as string)} / {time(r.before?.["check_out"] as string)} →{" "}
            {time(r.after["check_out"] as string)}
          </p>
        ))
      )}
    </details>
  );
}
export function AttendanceSettings() {
  const me = useMe(),
    office = useQuery(officeSettingsOptions(me.profile.organization_id)),
    tracking = useTrackingSettings();
  if (!me.isAdmin) return null;
  if (office.isError || tracking.isError)
    return (
      <p role="alert" className="text-sm">
        Attendance settings unavailable. Install the office attendance migration or retry.
      </p>
    );
  if (!office.data || tracking.isPending) return <p>Loading attendance settings…</p>;
  return <OfficeSettingsForm initial={office.data} schedule={tracking.data} />;
}
function OfficeSettingsForm({
  initial,
  schedule,
}: {
  initial: OfficeSettings;
  schedule: ReturnType<typeof useTrackingSettings>["data"];
}) {
  const qc = useQueryClient(),
    me = useMe();
  const [f, setF] = useState(initial),
    [days, setDays] = useState(schedule?.working_days ?? []),
    [start, setStart] = useState(schedule?.starts_at.slice(0, 5) ?? ""),
    [end, setEnd] = useState(schedule?.ends_at.slice(0, 5) ?? ""),
    [holiday, setHoliday] = useState(""),
    [busy, setBusy] = useState(false);
  const territories = useQuery({
    queryKey: ["territories", "office-options", me.profile.organization_id],
    queryFn: async ({ signal }) => {
      const { data, error } = await crmTable("territories")
        .select("id,name,status")
        .eq("organization_id", me.profile.organization_id)
        .order("name")
        .abortSignal(signal);
      if (error) throw error;
      return data as { id: string; name: string; status: string }[];
    },
  });
  const set = <K extends keyof OfficeSettings>(k: K, v: OfficeSettings[K]) =>
    setF((p) => ({ ...p, [k]: v }));
  async function save() {
    setBusy(true);
    try {
      await crmRpc("crm_save_office_attendance_settings", {
        _data: { ...f, working_days: days, starts_at: start, ends_at: end },
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["office-attendance-settings"] }),
        qc.invalidateQueries({ queryKey: ["crm-tracking-settings"] }),
        qc.invalidateQueries({ queryKey: ["attendance"] }),
        qc.invalidateQueries({ queryKey: ["territories"] }),
      ]);
      toast.success("Attendance settings saved");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 min-w-0">
      <h2 className="font-semibold">Attendance Settings</h2>
      <p className="text-xs text-muted-foreground">
        Select one official office boundary. Working days and hours are shared with the existing
        location schedule.{" "}
        <Link to="/territories" className="underline text-primary">
          Manage territories
        </Link>
        .
      </p>
      <FormField label="Office territory">
        <select
          className={compactSelect}
          value={f.territory_id ?? ""}
          onChange={(e) => set("territory_id", e.target.value || null)}
        >
          <option value="">Not configured</option>
          {territories.data
            ?.filter((t) => t.status === "active" || t.id === f.territory_id)
            .map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.status !== "active" ? " (inactive)" : ""}
              </option>
            ))}
        </select>
      </FormField>
      <div className="grid grid-cols-2 gap-2">
        <FormField label="Office starts">
          <Input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
        </FormField>
        <FormField label="Office closes">
          <Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
        </FormField>
      </div>
      <p className="text-sm font-medium">Working days (unselected days are weekly holidays)</p>
      <div className="flex flex-wrap gap-2">
        {dayNames.map((d, i) => (
          <Button
            key={d}
            size="sm"
            variant={days.includes(i) ? "default" : "outline"}
            aria-pressed={days.includes(i)}
            onClick={() => setDays((x) => (x.includes(i) ? x.filter((y) => y !== i) : [...x, i]))}
          >
            {d}
          </Button>
        ))}
      </div>
      <FormField label="Company holiday">
        <div className="flex min-w-0 gap-2">
          <Input type="date" value={holiday} onChange={(e) => setHoliday(e.target.value)} />
          <Button
            disabled={!holiday || f.holidays.includes(holiday)}
            onClick={() => {
              set("holidays", [...f.holidays, holiday].sort());
              setHoliday("");
            }}
          >
            Add
          </Button>
        </div>
      </FormField>
      <div className="flex flex-wrap gap-1">
        {f.holidays.map((d) => (
          <Button
            key={d}
            size="sm"
            variant="outline"
            aria-label={`Remove holiday ${d}`}
            onClick={() =>
              set(
                "holidays",
                f.holidays.filter((x) => x !== d),
              )
            }
          >
            {d} ×
          </Button>
        ))}
      </div>
      {(
        [
          ["enabled", "Automatic attendance"],
          ["auto_in", "Automatic check-in"],
          ["auto_out", "Automatic checkout"],
          ["manual_enabled", "Manual attendance"],
        ] as const
      ).map(([key, label]) => (
        <label key={key} className="flex gap-2 items-center text-sm">
          <input type="checkbox" checked={f[key]} onChange={(e) => set(key, e.target.checked)} />
          {label}
        </label>
      ))}
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ["grace_minutes", "Late grace (min)", 0, 120],
            ["accuracy_m", "GPS threshold (m)", 5, 100],
            ["entry_seconds", "Entry dwell (sec)", 30, 600],
            ["exit_seconds", "Exit dwell (sec)", 30, 600],
            ["early_minutes", "Early window (min)", 0, 120],
            ["late_minutes", "After-hours window (min)", 0, 180],
          ] as const
        ).map(([k, label, min, max]) => (
          <FormField key={k} label={label}>
            <Input
              type="number"
              min={min}
              max={max}
              value={f[k]}
              onChange={(e) => set(k, Number(e.target.value))}
            />
          </FormField>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Zero extended minutes disables tracking outside normal work hours. Members retain location
        consent and can stop sharing. Temporary departures do not close attendance.
      </p>
      <Button
        disabled={
          busy || !days.length || !start || !end || start === end || (f.enabled && !f.territory_id)
        }
        onClick={() => void save()}
      >
        {busy ? "Saving…" : "Save attendance settings"}
      </Button>
    </section>
  );
}
