import { MapPin, Users, Files } from "lucide-react";
import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { VisitSchedule } from "./visit-schedule";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMe } from "@/hooks/use-me";
import { personName, usePeopleMap } from "@/hooks/use-directory";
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
import { crmTable, dhakaTime, type CustomerVisit } from "@/lib/customer-workflows";
import { supabase } from "@/integrations/supabase/client";
import {
  downloadDocuments,
  fileActionError,
  fileSize,
  type LeadDocument,
} from "@/lib/lead-documents";
import { toast } from "sonner";
import { compactSelect, CustomerVisits, FormField } from "./customer-workspace";
import { DocumentPreview, fileType } from "./lead-file-manager";
import { SalesDocuments } from "./sales-documents";
import {
  HistoryPanel,
  HistoryFilterFields,
  HistoryField,
  HistoryPerson,
  HistoryPagination,
} from "./activity-history";
import { emptyHistoryFilters, historyDateBounds, visitDuration } from "@/lib/activity-history";
import { useWorkflowMutation } from "@/hooks/use-sales-workflow";

type Meeting = {
  id: string;
  lead_id: string;
  title: string;
  location: string;
  starts_at: string;
  ends_at: string | null;
  recorded_by: string;
  participants: string[];
  client_representatives: string | null;
  purpose: string | null;
  notes: string | null;
  outcome: string | null;
  visit_id: string | null;
  updated_at: string;
};
const meetingFields = [
  ["client_representatives", "Client representatives"],
  ["purpose", "Purpose"],
  ["notes", "Discussion notes"],
  ["outcome", "Outcome"],
] as const;
function dhakaInput(value?: string | null) {
  return value ? new Date(Date.parse(value) + 21600000).toISOString().slice(0, 16) : "";
}

export function CustomerAchievements({
  leadId,
  canContribute,
  canEdit,
  openFiles,
}: {
  leadId: string;
  canContribute: boolean;
  canEdit: boolean;
  openFiles: () => void;
}) {
  const people = usePeopleMap();
  const [visitHistory, setVisitHistory] = useState(false);
  const [recordVisit, setRecordVisit] = useState(false);
  const [scheduleVisit, setScheduleVisit] = useState(false);
  const [meetings, setMeetings] = useState(false);
  const [editing, setEditing] = useState<"new" | null>(null);
  const [preview, setPreview] = useState(false);
  const historyTrigger = useRef<HTMLButtonElement | null>(null);
  const returnFocus = () => historyTrigger.current?.focus({ preventScroll: true });
  const recentVisit = useQuery({
    queryKey: ["crm-visits", leadId, "achievement"],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_customer_visits")
        .select("*,crm_customer_locations(name)")
        .eq("lead_id", leadId)
        .eq("status", "confirmed")
        .order("arrived_at", { ascending: false })
        .order("id")
        .limit(1);
      if (error) throw new Error(error.message);
      return (
        (data?.[0] as
          (CustomerVisit & { crm_customer_locations?: { name: string } }) | undefined) ?? null
      );
    },
  });
  const recentMeeting = useQuery({
    queryKey: ["crm-meetings", leadId, "latest"],
    queryFn: async ({ signal }) => {
      const { data, error } = await crmTable("crm_customer_meetings")
        .select("*")
        .eq("lead_id", leadId)
        .order("starts_at", { ascending: false })
        .order("id")
        .limit(1)
        .abortSignal(signal);
      if (error) throw new Error(error.message);
      return (data?.[0] as Meeting | undefined) ?? null;
    },
  });
  const file = useQuery({
    queryKey: ["lead-assets", "file", leadId, "latest"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("lead_assets")
        .select("*")
        .eq("lead_id", leadId)
        .eq("category", "file")
        .eq("ready", true)
        .order("created_at", { ascending: false })
        .order("id")
        .limit(1);
      if (error) throw new Error(error.message);
      return (data[0] as LeadDocument | undefined) ?? null;
    },
  });
  const visit = recentVisit.data;
  const meeting = recentMeeting.data;
  const latestFile = file.data;
  const FileIcon = latestFile ? fileType(latestFile.mime_type).icon : null;
  function download(file: LeadDocument) {
    void downloadDocuments([file]).catch((error) => toast.error(fileActionError(error)));
  }
  return (
    <>
      {scheduleVisit && <VisitSchedule lead={leadId} close={() => setScheduleVisit(false)} />}
      <div className="@container">
        <div className="grid min-w-0 gap-3 @min-[42rem]:grid-cols-3">
          <ActivityCard
            title="Last Visit"
            icon={<MapPin className="size-4" />}
            actions={
              <>
                {canContribute && (
                  <Button size="sm" variant="outline" onClick={() => setRecordVisit(true)}>
                    Record Visit
                  </Button>
                )}
                {canContribute && (
                  <Button size="sm" variant="outline" onClick={() => setScheduleVisit(true)}>
                    Schedule Visit
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={visitHistory}
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    historyTrigger.current = event.currentTarget;
                    setVisitHistory(true);
                  }}
                >
                  View Visit History
                </Button>
              </>
            }
          >
            {visit ? (
              <>
                <p className="font-medium">{dhakaTime(visit.arrived_at, true)}</p>
                <ActivityValue label="Employee" value={personName(people.get(visit.employee_id))} />
                <ActivityValue
                  label="Location"
                  value={visit.crm_customer_locations?.name ?? "Location unspecified"}
                />
                <ActivityValue
                  label="Source"
                  value={visit.source === "gps" ? "GPS-confirmed" : "Manual"}
                />
                {visit.departed_at && (
                  <ActivityValue
                    label="Duration"
                    value={`${Math.round((Date.parse(visit.departed_at) - Date.parse(visit.arrived_at)) / 60000)} min`}
                  />
                )}
                <ActivityValue label="Purpose" value={visit.purpose} />
                <ActivityValue label="Outcome" value={visit.outcome} />
                <ActivityValue label="Next action" value={visit.next_action} />
                <ActivityValue label="Meeting notes" value={visit.meeting_notes} />
              </>
            ) : (
              <AchievementState
                pending={recentVisit.isPending}
                error={recentVisit.isError}
                empty="No confirmed visits."
              />
            )}
          </ActivityCard>
          <ActivityCard
            title="Last Meeting"
            icon={<Users className="size-4" />}
            actions={
              <>
                {canContribute && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(event) => {
                      historyTrigger.current = event.currentTarget;
                      setEditing("new");
                    }}
                  >
                    Record Meeting
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={meetings}
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    historyTrigger.current = event.currentTarget;
                    setMeetings(true);
                  }}
                >
                  View Meeting History
                </Button>
              </>
            }
          >
            {meeting ? (
              <>
                <p className="font-medium">{dhakaTime(meeting.starts_at, true)}</p>
                <ActivityValue label="Subject" value={meeting.title} />
                <ActivityValue
                  label="Employee"
                  value={personName(people.get(meeting.recorded_by))}
                />
                {meeting.participants.length > 0 && (
                  <ActivityValue
                    label="Participants"
                    value={meeting.participants.map((id) => personName(people.get(id))).join(", ")}
                  />
                )}
                <ActivityValue label="Location" value={meeting.location} />
                <ActivityValue label="Outcome" value={meeting.outcome} />
              </>
            ) : (
              <AchievementState
                pending={recentMeeting.isPending}
                error={recentMeeting.isError}
                empty="No recorded meetings."
              />
            )}
          </ActivityCard>
          <ActivityCard
            title="Last File"
            icon={<Files className="size-4" />}
            actions={
              <>
                {latestFile && (
                  <Button size="sm" variant="outline" onClick={() => setPreview(true)}>
                    Preview File
                  </Button>
                )}
                {latestFile && (
                  <Button size="sm" variant="outline" onClick={() => download(latestFile)}>
                    Download File
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={openFiles}>
                  View All Files
                </Button>
              </>
            }
          >
            {latestFile ? (
              <>
                <div className="flex min-w-0 items-start gap-2">
                  {FileIcon && (
                    <FileIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                  )}
                  <p className="min-w-0 font-medium break-words [overflow-wrap:anywhere]">
                    {latestFile.name}
                  </p>
                </div>
                <p className="text-muted-foreground">
                  {fileSize(latestFile.size_bytes)} · {fileType(latestFile.mime_type).label}
                </p>
                <ActivityValue
                  label="Direction"
                  value={
                    latestFile.direction
                      ? latestFile.direction.charAt(0).toUpperCase() + latestFile.direction.slice(1)
                      : "Internal"
                  }
                />
                <ActivityValue
                  label="Uploaded by"
                  value={personName(people.get(latestFile.uploaded_by))}
                />
                <ActivityValue label="Uploaded" value={dhakaTime(latestFile.created_at, true)} />
              </>
            ) : (
              <AchievementState
                pending={file.isPending}
                error={file.isError}
                empty="No available files."
              />
            )}
          </ActivityCard>
        </div>
      </div>
      {visitHistory && (
        <HistoryPanel
          title="Visit history"
          close={() => setVisitHistory(false)}
          returnFocus={returnFocus}
        >
          <CustomerVisits leadId={leadId} canRecord={canContribute} />
        </HistoryPanel>
      )}
      {recordVisit && (
        <CustomerVisits
          leadId={leadId}
          canRecord={canContribute}
          startRecording
          onRecordClosed={() => setRecordVisit(false)}
        />
      )}
      {meetings && (
        <HistoryPanel
          title="Meeting history"
          close={() => setMeetings(false)}
          returnFocus={returnFocus}
        >
          <MeetingHistory leadId={leadId} canContribute={canContribute} canEdit={canEdit} />
        </HistoryPanel>
      )}
      {editing === "new" && (
        <MeetingEditor
          leadId={leadId}
          meeting={null}
          close={() => setEditing(null)}
          saved={() => {
            setEditing(null);
            setMeetings(true);
          }}
        />
      )}
      {preview && latestFile && (
        <Dialog open onOpenChange={(open) => !open && setPreview(false)}>
          <DialogContent className="flex h-[88dvh] max-w-5xl flex-col">
            <DocumentPreview file={latestFile} busy={false} download={() => download(latestFile)} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function MeetingHistory({
  leadId,
  canContribute,
  canEdit,
}: {
  leadId: string;
  canContribute: boolean;
  canEdit: boolean;
}) {
  const me = useMe();
  const people = usePeopleMap();
  const [filters, setFilters] = useState(emptyHistoryFilters);
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<Meeting | null>(null);
  const [openMeeting, setOpenMeeting] = useState("");
  const bounds = historyDateBounds(filters.from, filters.to);
  const history = useQuery({
    queryKey: ["crm-meetings", leadId, "history", page, filters],
    enabled: !bounds.invalid,
    queryFn: async ({ signal }) => {
      let req = crmTable("crm_customer_meetings")
        .select("*", { count: "exact" })
        .eq("lead_id", leadId)
        .order("starts_at", { ascending: false })
        .order("id");
      if (bounds.start) req = req.gte("starts_at", bounds.start);
      if (bounds.end) req = req.lt("starts_at", bounds.end);
      if (filters.employee) req = req.eq("recorded_by", filters.employee);
      const { data, error, count } = await req.range(page * 15, page * 15 + 14).abortSignal(signal);
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as Meeting[], count: count ?? 0 };
    },
  });
  return (
    <div className="min-w-0 space-y-4 text-sm">
      <HistoryFilterFields
        filters={filters}
        people={people}
        onChange={(next) => {
          setFilters(next);
          setPage(0);
          setOpenMeeting("");
        }}
      />
      {bounds.invalid && (
        <p role="alert" className="text-destructive">
          Choose a valid date range.
        </p>
      )}
      {history.isLoading && (
        <p role="status" className="text-muted-foreground">
          Loading meetings…
        </p>
      )}
      {history.isError && (
        <p role="alert" className="text-destructive">
          Unable to load meetings.{" "}
          <Button variant="link" size="sm" onClick={() => void history.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {history.isSuccess && !history.data.rows.length && (
        <p className="text-muted-foreground">No recorded meetings match these filters.</p>
      )}
      {!bounds.invalid &&
        !history.isError &&
        history.data?.rows.map((entry) => {
          const canEditMeeting = canContribute && (canEdit || entry.recorded_by === me.id);
          return (
            <article
              key={entry.id}
              className="relative min-w-0 space-y-3 border-l-2 border-border py-2 pl-4 before:absolute before:-left-[5px] before:top-4 before:size-2 before:rounded-full before:bg-primary"
            >
              <header>
                <p className="font-medium [overflow-wrap:anywhere]">{entry.title}</p>
                <p className="text-xs text-muted-foreground">{dhakaTime(entry.starts_at, true)}</p>
              </header>
              <HistoryPerson person={people.get(entry.recorded_by)} />
              <dl className="grid min-w-0 gap-2 sm:grid-cols-2">
                <HistoryField label="Start">{dhakaTime(entry.starts_at, true)}</HistoryField>
                <HistoryField label="End">
                  {entry.ends_at ? dhakaTime(entry.ends_at, true) : "Not recorded"}
                </HistoryField>
                <HistoryField label="Duration">
                  {visitDuration(entry.starts_at, entry.ends_at)}
                </HistoryField>
                <HistoryField label="Location">{entry.location}</HistoryField>
                <HistoryField label="Participants">
                  {entry.participants.map((id) => personName(people.get(id))).join(", ") || null}
                </HistoryField>
                {meetingFields.map(([key, label]) => (
                  <HistoryField key={key} label={label}>
                    {entry[key]}
                  </HistoryField>
                ))}
              </dl>
              {entry.visit_id && (
                <p className="text-xs text-muted-foreground">Linked to a confirmed visit</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  aria-expanded={openMeeting === entry.id}
                  onClick={() => setOpenMeeting(openMeeting === entry.id ? "" : entry.id)}
                >
                  {openMeeting === entry.id ? "Hide documents" : "Meeting documents"}
                </Button>
                {canEditMeeting && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(entry)}>
                    Edit Meeting
                  </Button>
                )}
              </div>
              {openMeeting === entry.id && (
                <SalesDocuments
                  record={{ kind: "meeting", id: entry.id }}
                  allowUpload={canEditMeeting}
                />
              )}
            </article>
          );
        })}
      {!bounds.invalid &&
        !history.isError &&
        history.data &&
        (history.data.count > 15 || page > 0) && (
          <HistoryPagination page={page} count={history.data.count} size={15} setPage={setPage} />
        )}
      {editing && (
        <MeetingEditor
          leadId={leadId}
          meeting={editing}
          close={() => setEditing(null)}
          saved={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function AchievementState({
  pending,
  error,
  empty,
}: {
  pending: boolean;
  error: boolean;
  empty: string;
}) {
  return (
    <p className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
      {pending ? "Loading…" : error ? "Currently unavailable." : empty}
    </p>
  );
}

function MeetingEditor({
  leadId,
  meeting,
  close,
  saved,
}: {
  leadId: string;
  meeting: Meeting | null;
  close: () => void;
  saved: () => void;
}) {
  const [request] = useState(() => crypto.randomUUID());
  const qc = useQueryClient();
  const me = useMe();
  const people = usePeopleMap();
  const { data: workflowOptions } = useWorkflowOptions();
  const visitPurposes = workflowLabels(workflowOptions, "meeting_purpose");
  const visitOutcomes = workflowLabels(workflowOptions, "meeting_outcome");
  const [participants, setParticipants] = useState(meeting?.participants ?? [me.id]);
  const { busy, run } = useWorkflowMutation();
  const visits = useQuery({
    queryKey: ["crm-visits", leadId, "meeting"],
    queryFn: async () => {
      const { data, error } = await crmTable("crm_customer_visits")
        .select("id,arrived_at,purpose")
        .eq("lead_id", leadId)
        .eq("status", "confirmed")
        .order("arrived_at", { ascending: false })
        .limit(50);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as Pick<CustomerVisit, "id" | "arrived_at" | "purpose">[];
      if (meeting?.visit_id && !rows.some((v) => v.id === meeting.visit_id)) {
        const prior = await crmTable("crm_customer_visits")
          .select("id,arrived_at,purpose")
          .eq("id", meeting.visit_id)
          .maybeSingle();
        if (prior.data)
          rows.push(prior.data as Pick<CustomerVisit, "id" | "arrived_at" | "purpose">);
      }
      return rows;
    },
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const row = Object.fromEntries(new FormData(event.currentTarget));
    void run(
      "crm_save_customer_meeting",
      {
        _id: meeting?.id ?? null,
        _lead: leadId,
        _data: {
          ...row,
          starts_at: row["starts_at"] + "+06:00",
          ends_at: row["ends_at"] ? row["ends_at"] + "+06:00" : null,
          participants,
          request_id: request,
          expected_updated_at: meeting?.updated_at ?? null,
        },
      },
      () => {
        void qc.invalidateQueries({ queryKey: ["crm-meetings", leadId] });
        saved();
      },
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{meeting ? "Edit Meeting" : "Record physical meeting"}</DialogTitle>
          <DialogDescription>
            Enter the actual meeting time in Asia/Dhaka. Documents can be added from meeting
            history.
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-2" onSubmit={submit}>
          <FormField label="Meeting title">
            <Input name="title" required maxLength={200} defaultValue={meeting?.title} />
          </FormField>
          <div className="grid gap-2 sm:grid-cols-2">
            <FormField label="Meeting start">
              <Input
                name="starts_at"
                type="datetime-local"
                required
                defaultValue={dhakaInput(meeting?.starts_at)}
              />
            </FormField>
            <FormField label="Meeting end">
              <Input
                name="ends_at"
                type="datetime-local"
                defaultValue={dhakaInput(meeting?.ends_at)}
              />
            </FormField>
          </div>
          <FormField label="Physical location">
            <Input name="location" required maxLength={500} defaultValue={meeting?.location} />
          </FormField>
          <FormField label="Add CRM participant">
            <select
              className={compactSelect}
              value=""
              onChange={(event) => {
                if (event.target.value) setParticipants([...participants, event.target.value]);
              }}
            >
              <option value="">Choose employee</option>
              {[...people.values()]
                .filter((person) => person.status === "active" && !participants.includes(person.id))
                .map((person) => (
                  <option value={person.id} key={person.id}>
                    {personName(person)}
                  </option>
                ))}
            </select>
          </FormField>
          <div className="flex flex-wrap gap-1">
            {participants.map((id) => (
              <Button
                type="button"
                size="sm"
                variant="outline"
                key={id}
                aria-label={`Remove ${personName(people.get(id))}`}
                onClick={() => setParticipants(participants.filter((p) => p !== id))}
              >
                {personName(people.get(id))} ×
              </Button>
            ))}
          </div>
          <FormField label="Confirmed visit (optional)">
            <select
              key={visits.data?.length ?? 0}
              className={compactSelect}
              name="visit_id"
              defaultValue={meeting?.visit_id ?? ""}
            >
              <option value="">No visit</option>
              {visits.data?.map((visit) => (
                <option key={visit.id} value={visit.id}>
                  {dhakaTime(visit.arrived_at, true)} · {visit.purpose || "Visit"}
                </option>
              ))}
            </select>
          </FormField>
          {meetingFields.map(([key, label]) => (
            <FormField label={label} key={key}>
              {key === "purpose" || key === "outcome" ? (
                <>
                  <Input
                    name={key}
                    list={`meeting-${key}-suggestions`}
                    maxLength={3000}
                    defaultValue={meeting?.[key] ?? ""}
                  />
                  <datalist id={`meeting-${key}-suggestions`}>
                    {(key === "purpose" ? visitPurposes : visitOutcomes).map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                </>
              ) : (
                <Textarea
                  name={key}
                  rows={2}
                  maxLength={3000}
                  defaultValue={meeting?.[key] ?? ""}
                />
              )}
            </FormField>
          ))}
          <Button disabled={busy || (Boolean(meeting?.visit_id) && !visits.isSuccess)}>
            Save Meeting
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ActivityCard({
  title,
  icon,
  children,
  actions,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 text-sm">
      <h3 className="flex items-center gap-2 font-medium">
        <span className="text-muted-foreground">{icon}</span>
        {title}
      </h3>
      <div className="min-w-0 grow space-y-1.5 [overflow-wrap:anywhere]">{children}</div>
      <div className="grid grid-cols-2 gap-1 border-t pt-2 [&_button]:min-h-10 [&_button]:min-w-0 [&_button]:w-full [&_button]:whitespace-normal [&_button]:h-auto [&_button]:px-1.5 [&_button]:py-2 [&_button:last-child]:col-span-2 [&_button:first-child:nth-last-child(2)]:col-span-2">
        {actions}
      </div>
    </article>
  );
}
function ActivityValue({ label, value }: { label: string; value?: string | null | undefined }) {
  return value ? (
    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      <span className="text-muted-foreground">{label} · </span>
      {value}
    </p>
  ) : null;
}
