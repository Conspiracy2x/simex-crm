import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { VisitSchedule } from "./visit-schedule";
import { useState, type FormEvent } from "react";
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
  const [editing, setEditing] = useState<Meeting | "new" | null>(null);
  const [preview, setPreview] = useState(false);
  const [page, setPage] = useState(0);
  const [openMeeting, setOpenMeeting] = useState("");
  const me = useMe();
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
    queryKey: ["crm-meetings", leadId, meetings ? page : "latest"],
    queryFn: async () => {
      const { data, error, count } = await crmTable("crm_customer_meetings")
        .select("*", { count: "exact" })
        .eq("lead_id", leadId)
        .order("starts_at", { ascending: false })
        .order("id")
        .range(meetings ? page * 10 : 0, meetings ? page * 10 + 9 : 0);
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as Meeting[], count: count ?? 0 };
    },
  });
  const lastMeeting = useQuery({
    queryKey: ["crm-meetings", leadId, "latest"],
    enabled: meetings,
    queryFn: async () => {
      const { data, error } = await crmTable("crm_customer_meetings")
        .select("*")
        .eq("lead_id", leadId)
        .order("starts_at", { ascending: false })
        .order("id")
        .limit(1);
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as Meeting[], count: data?.length ?? 0 };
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
  const meeting = (meetings ? lastMeeting : recentMeeting).data?.rows[0];
  const latestFile = file.data;
  const FileIcon = latestFile ? fileType(latestFile.mime_type).icon : null;
  function download(file: LeadDocument) {
    void downloadDocuments([file]).catch((error) => toast.error(fileActionError(error)));
  }
  return (
    <>
      {scheduleVisit && <VisitSchedule lead={leadId} close={() => setScheduleVisit(false)} />}
      <div className="grid gap-2 sm:grid-cols-3">
        <article className="min-w-0 space-y-2 rounded-md border p-2.5 text-sm">
          <h3 className="font-semibold">Last Visit</h3>
          {visit ? (
            <div className="space-y-1">
              <p>
                {dhakaTime(visit.arrived_at, true)} · {personName(people.get(visit.employee_id))}
              </p>
              <p className="text-xs text-muted-foreground">
                {visit.crm_customer_locations?.name ?? "Location unspecified"} ·{" "}
                {visit.source === "gps" ? "GPS detected" : "Manual"}
                {visit.departed_at
                  ? ` · ${Math.round((Date.parse(visit.departed_at) - Date.parse(visit.arrived_at)) / 60000)} min`
                  : ""}
              </p>
              {visit.outcome && <p className="text-xs">{visit.outcome}</p>}
              {visit.next_action && <p className="text-xs">Next action · {visit.next_action}</p>}
              {(visit.purpose || visit.meeting_notes) && (
                <p className="line-clamp-2 break-words">{visit.purpose || visit.meeting_notes}</p>
              )}
            </div>
          ) : (
            <AchievementState
              pending={recentVisit.isPending}
              error={recentVisit.isError}
              empty="No confirmed visits."
            />
          )}
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-auto whitespace-normal px-1.5 py-1"
              aria-expanded={visitHistory}
              onClick={() => setVisitHistory(!visitHistory)}
            >
              View Visit History
            </Button>
            {canContribute && (
              <Button
                size="sm"
                variant="outline"
                className="h-auto whitespace-normal px-1.5 py-1"
                onClick={() => setRecordVisit(true)}
              >
                Record Visit
              </Button>
            )}
            {canContribute && (
              <Button
                size="sm"
                variant="outline"
                className="h-auto whitespace-normal px-1.5 py-1"
                onClick={() => setScheduleVisit(true)}
              >
                Schedule Visit
              </Button>
            )}
          </div>
        </article>
        <article className="min-w-0 space-y-2 rounded-md border p-2.5 text-sm">
          <h3 className="font-semibold">Last Meeting</h3>
          {meeting ? (
            <div className="space-y-1">
              <strong className="block break-words">{meeting.title}</strong>
              <p>
                {dhakaTime(meeting.starts_at, true)} · {meeting.location}
              </p>
              <p className="text-xs text-muted-foreground">
                {(meeting.participants.length ? meeting.participants : [meeting.recorded_by])
                  .map((id) => personName(people.get(id)))
                  .join(", ")}
              </p>
              {meeting.outcome && <p className="line-clamp-2 break-words">{meeting.outcome}</p>}
            </div>
          ) : (
            <AchievementState
              pending={recentMeeting.isPending}
              error={recentMeeting.isError}
              empty="No recorded meetings."
            />
          )}
          <div className="flex flex-wrap gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="h-auto whitespace-normal px-1.5 py-1"
              aria-expanded={meetings}
              onClick={() => {
                setPage(0);
                setMeetings(!meetings);
              }}
            >
              View Meeting History
            </Button>
            {canContribute && (
              <Button
                size="sm"
                variant="outline"
                className="h-auto whitespace-normal px-1.5 py-1"
                onClick={() => setEditing("new")}
              >
                Record Meeting
              </Button>
            )}
          </div>
        </article>
        <article className="min-w-0 space-y-2 rounded-md border p-2.5 text-sm">
          <h3 className="font-semibold">Last File</h3>
          {latestFile ? (
            <>
              <p className="flex items-center gap-2 break-all">
                {FileIcon && <FileIcon className="size-4 shrink-0" />}
                {latestFile.name}
              </p>
              <p className="text-xs capitalize text-muted-foreground">
                {fileSize(latestFile.size_bytes)} · {latestFile.direction ?? "Internal"} ·{" "}
                {personName(people.get(latestFile.uploaded_by))} ·{" "}
                {dhakaTime(latestFile.created_at, true)}
              </p>
            </>
          ) : (
            <AchievementState
              pending={file.isPending}
              error={file.isError}
              empty="No available files."
            />
          )}
          <div className="flex flex-wrap gap-1">
            {latestFile && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-auto px-1.5 py-1"
                  onClick={() => setPreview(true)}
                >
                  Preview File
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-auto px-1.5 py-1"
                  onClick={() => download(latestFile)}
                >
                  Download File
                </Button>
              </>
            )}
            <Button size="sm" variant="ghost" className="h-auto px-1.5 py-1" onClick={openFiles}>
              View All Files
            </Button>
          </div>
        </article>
      </div>
      {visitHistory && <CustomerVisits leadId={leadId} canRecord={canContribute} />}
      {recordVisit && (
        <CustomerVisits
          leadId={leadId}
          canRecord={canContribute}
          startRecording
          onRecordClosed={() => setRecordVisit(false)}
        />
      )}
      {meetings && (
        <div className="space-y-2 text-sm">
          <h3 className="font-semibold">Meeting history</h3>
          {!recentMeeting.data?.rows.length && (
            <AchievementState
              pending={recentMeeting.isPending}
              error={recentMeeting.isError}
              empty="No recorded meetings."
            />
          )}
          {recentMeeting.data?.rows.map((entry) => {
            const canEditMeeting = canContribute && (canEdit || entry.recorded_by === me.id);
            return (
              <details
                key={entry.id}
                className="rounded-md border p-2"
                onToggle={(event) => {
                  if (event.currentTarget.open) setOpenMeeting(entry.id);
                  else setOpenMeeting((old) => (old === entry.id ? "" : old));
                }}
              >
                <summary className="cursor-pointer">
                  {entry.title} · {dhakaTime(entry.starts_at, true)} · {entry.location}
                </summary>
                <p>
                  Participants:{" "}
                  {entry.participants.map((id) => personName(people.get(id))).join(", ") || "—"}
                </p>
                <p>
                  Recorded by {personName(people.get(entry.recorded_by))}
                  {entry.ends_at ? ` · Ended ${dhakaTime(entry.ends_at, true)}` : ""}
                </p>
                {meetingFields.map(
                  ([key, label]) =>
                    entry[key] && (
                      <p className="whitespace-pre-wrap break-words" key={key}>
                        {label}: {entry[key]}
                      </p>
                    ),
                )}
                {entry.visit_id && <p>Linked to a confirmed visit</p>}
                {openMeeting === entry.id && (
                  <SalesDocuments
                    record={{ kind: "meeting", id: entry.id }}
                    allowUpload={canEditMeeting}
                  />
                )}
                {canEditMeeting && (
                  <Button size="sm" variant="outline" onClick={() => setEditing(entry)}>
                    Edit Meeting
                  </Button>
                )}
              </details>
            );
          })}
          {!!recentMeeting.data && recentMeeting.data.count > 10 && (
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={(page + 1) * 10 >= recentMeeting.data.count}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </div>
      )}
      {editing && (
        <MeetingEditor
          leadId={leadId}
          meeting={editing === "new" ? null : editing}
          close={() => setEditing(null)}
          saved={() => {
            setEditing(null);
            setPage(0);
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
