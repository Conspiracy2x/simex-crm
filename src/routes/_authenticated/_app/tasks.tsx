import { displayTaskTitle, linkedCustomerName } from "@/lib/task-display";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Circle, Play, Plus, Trash2, XCircle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { ErrorState, Loading, PersonSelect, PriorityBadge, fmtDate } from "@/components/crm/common";
import { TaskDialog, type Task } from "@/components/crm/task-dialog";
import { PersonIdentity } from "@/components/crm/person-avatar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMe } from "@/hooks/use-me";
import { usePeople, usePeopleMap, personName } from "@/hooks/use-directory";
import {
  ACTIVITY_LABEL,
  TASK_STATUSES,
  isTaskOverdue,
  type ActivityType,
  type TaskStatus,
} from "@/lib/crm";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/_app/tasks")({
  head: () => ({
    meta: [
      { title: "Tasks & Activities · SIMEX CRM" },
      {
        name: "description",
        content: "Follow-ups, site visits, reminders and the latest field activity.",
      },
      { property: "og:title", content: "Tasks & Activities · SIMEX CRM" },
      {
        property: "og:description",
        content: "Follow-ups, site visits, reminders and the latest field activity.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TasksPage,
});

const PAGE = 25;
type StatusFilter = TaskStatus | "open" | "overdue" | "all";

function TasksPage() {
  return (
    <div>
      <PageHeader
        title="Tasks & Activities"
        description="Overdue status is calculated from the due date, so it's always current."
      />
      <PageBody>
        <Tabs defaultValue="tasks">
          <TabsList>
            <TabsTrigger value="tasks">Tasks</TabsTrigger>
            <TabsTrigger value="activities">Activities</TabsTrigger>
          </TabsList>
          <TabsContent value="tasks" className="mt-4">
            <TasksTab />
          </TabsContent>
          <TabsContent value="activities" className="mt-4">
            <ActivitiesTab />
          </TabsContent>
        </Tabs>
      </PageBody>
    </div>
  );
}

function useLeadNames(ids: string[]) {
  return useQuery({
    queryKey: ["lead-names", [...ids].sort()],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select("id, name, company_name")
        .in("id", ids);
      if (error) throw error;
      return new Map((data ?? []).map((l) => [l.id, linkedCustomerName(l)]));
    },
  });
}

function TasksTab() {
  const me = useMe();
  const qc = useQueryClient();
  const { data: people = [] } = usePeople();
  const peopleMap = usePeopleMap();
  const [status, setStatus] = useState<StatusFilter>("open");
  const [assignee, setAssignee] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  const [page, setPage] = useState(0);
  const [dlg, setDlg] = useState<{ open: boolean; task: Task | null }>({ open: false, task: null });
  const [del, setDel] = useState<Task | null>(null);

  const q = useQuery({
    queryKey: ["tasks", { status, assignee, mine, page }],
    placeholderData: (p) => p,
    queryFn: async () => {
      let query = supabase.from("tasks").select("*", { count: "exact" });
      if (status === "open" || status === "overdue")
        query = query.in("status", ["pending", "in_progress"]);
      else if (status !== "all") query = query.eq("status", status);
      if (status === "overdue") query = query.lt("due_at", new Date().toISOString());
      const who = mine ? me.id : assignee;
      if (who) query = query.eq("assigned_to", who);
      const { data, error, count } = await query
        .order("due_at", { ascending: true, nullsFirst: false })
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw error;
      return { rows: data ?? [], count: count ?? 0 };
    },
  });
  const rows = q.data?.rows ?? [];
  const names = useLeadNames([
    ...new Set(rows.map((r) => r.lead_id).filter((x): x is string => !!x)),
  ]);

  async function setTaskStatus(t: Task, s: TaskStatus) {
    const { error } = await supabase.from("tasks").update({ status: s }).eq("id", t.id);
    if (error) return void toast.error(error.message);
    void qc.invalidateQueries({ queryKey: ["tasks"] });
    void qc.invalidateQueries({ queryKey: ["lead-detail"] });
    void qc.invalidateQueries({ queryKey: ["map-tasks"] });
  }
  async function remove(t: Task) {
    const { error } = await supabase.from("tasks").delete().eq("id", t.id);
    if (error) return void toast.error(error.message);
    toast.success("Task deleted");
    setDel(null);
    void qc.invalidateQueries({ queryKey: ["tasks"] });
    void qc.invalidateQueries({ queryKey: ["map-tasks"] });
    void qc.invalidateQueries({ queryKey: ["lead-detail"] });
  }
  const pages = Math.max(1, Math.ceil((q.data?.count ?? 0) / PAGE));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 items-end gap-3 min-[360px]:grid-cols-2 lg:flex lg:flex-wrap">
        <div className="min-w-0 space-y-1.5 sm:w-44">
          <Label>Status</Label>
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as StatusFilter);
              setPage(0);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="overdue">Overdue</SelectItem>
              {TASK_STATUSES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1.5 sm:w-56">
          <Label>Assigned to</Label>
          <PersonSelect
            people={people.filter((p) => p.status === "active")}
            value={assignee}
            onChange={(v) => {
              setAssignee(v);
              setPage(0);
            }}
            allowNone
            noneLabel="Anyone"
          />
        </div>
        <label className="flex h-11 items-center gap-2 text-sm">
          <Switch
            checked={mine}
            onCheckedChange={(c) => {
              setMine(c);
              setPage(0);
            }}
          />{" "}
          Only mine
        </label>
        <div className="hidden sm:block sm:flex-1" />
        <Button onClick={() => setDlg({ open: true, task: null })}>
          <Plus /> New task
        </Button>
      </div>
      {q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <div>
          <div className="space-y-3 lg:hidden">
            {q.isLoading && <Loading />}
            {!q.isLoading && rows.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">No tasks here.</p>
            )}
            {rows.map((t) => {
              const overdue = isTaskOverdue(t);
              const closed = t.status === "completed" || t.status === "cancelled";
              return (
                <article
                  key={t.id}
                  className={cn(
                    "rounded-lg border bg-card p-4",
                    overdue && "border-destructive/40",
                  )}
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <Button
                      variant="ghost"
                      className="block h-auto whitespace-normal p-0 text-left hover:bg-transparent"
                      onClick={() => setDlg({ open: true, task: t })}
                    >
                      <span className="break-words font-semibold">
                        {displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}
                      </span>
                    </Button>
                    <PriorityBadge priority={t.priority} />
                  </div>
                  {t.lead_id && (
                    <Link
                      to="/leads/$leadId"
                      params={{ leadId: t.lead_id }}
                      className="mt-2 block text-sm text-primary hover:underline"
                    >
                      {names.data?.get(t.lead_id) ?? "Lead"}
                    </Link>
                  )}
                  <div className="mt-3 grid grid-cols-2 items-start gap-3 text-sm">
                    <div>
                      <p className="mb-1 text-xs text-muted-foreground">Assigned to</p>
                      <PersonIdentity person={peopleMap.get(t.assigned_to ?? "")} />
                    </div>
                    <div>
                      <p className="mb-1 text-xs text-muted-foreground">Due</p>
                      {fmtDate(t.due_at, true)}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Badge variant="secondary">
                      {TASK_STATUSES.find((s) => s.value === t.status)?.label}
                    </Badge>
                    {t.kind !== "manual" && (
                      <Badge variant="outline">
                        {t.kind === "site_visit" ? "Site visit" : "On-hold reminder"}
                      </Badge>
                    )}
                    {overdue && <Badge variant="destructive">Overdue</Badge>}
                  </div>
                  <div className="mt-3 flex items-center justify-end gap-1 border-t pt-2">
                    {t.status === "pending" && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Start"
                        aria-label={`Start ${displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}`}
                        onClick={() => void setTaskStatus(t, "in_progress")}
                      >
                        <Play />
                      </Button>
                    )}
                    {!closed && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="text-success"
                        title="Complete"
                        aria-label={`Complete ${displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}`}
                        onClick={() => void setTaskStatus(t, "completed")}
                      >
                        <CheckCircle2 />
                      </Button>
                    )}
                    {!closed && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Cancel task"
                        aria-label={`Cancel ${displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}`}
                        onClick={() => void setTaskStatus(t, "cancelled")}
                      >
                        <XCircle />
                      </Button>
                    )}
                    {closed && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Reopen"
                        aria-label={`Reopen ${displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}`}
                        onClick={() => void setTaskStatus(t, "pending")}
                      >
                        <Circle />
                      </Button>
                    )}
                    {t.kind === "manual" && (me.isAdmin || t.created_by === me.id) && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="text-destructive"
                        title="Delete"
                        aria-label={`Delete ${displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}`}
                        onClick={() => setDel(t)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
          <div className="hidden overflow-hidden rounded-lg border bg-card lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Task</TableHead>
                  <TableHead>Lead</TableHead>
                  <TableHead>Assignee</TableHead>
                  <TableHead>Priority</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {q.isLoading && (
                  <TableRow>
                    <TableCell colSpan={7}>
                      <Loading />
                    </TableCell>
                  </TableRow>
                )}
                {!q.isLoading && rows.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      No tasks here.
                    </TableCell>
                  </TableRow>
                )}
                {rows.map((t) => {
                  const overdue = isTaskOverdue(t);
                  const closed = t.status === "completed" || t.status === "cancelled";
                  return (
                    <TableRow key={t.id} className={cn(overdue && "bg-destructive/5")}>
                      <TableCell>
                        <button
                          className="text-left"
                          onClick={() => setDlg({ open: true, task: t })}
                        >
                          <p
                            className={cn(
                              "font-medium",
                              t.status === "cancelled" && "line-through text-muted-foreground",
                            )}
                          >
                            {displayTaskTitle(t, names.data?.get(t.lead_id ?? ""))}
                          </p>
                          {t.kind !== "manual" && (
                            <Badge variant="outline" className="mt-0.5 text-[10px]">
                              {t.kind === "site_visit" ? "Site visit" : "On-hold reminder"}
                            </Badge>
                          )}
                        </button>
                      </TableCell>
                      <TableCell className="text-sm">
                        {t.lead_id ? (
                          <Link
                            to="/leads/$leadId"
                            params={{ leadId: t.lead_id }}
                            className="text-primary hover:underline"
                          >
                            {names.data?.get(t.lead_id) ?? "Lead"}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        <PersonIdentity person={peopleMap.get(t.assigned_to ?? "")} />
                      </TableCell>
                      <TableCell>
                        <PriorityBadge priority={t.priority} />
                      </TableCell>
                      <TableCell className="text-sm">
                        {fmtDate(t.due_at, true)}{" "}
                        {overdue && (
                          <Badge variant="destructive" className="ml-1">
                            Overdue
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {TASK_STATUSES.find((s) => s.value === t.status)?.label}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="ml-auto grid w-max grid-cols-[repeat(4,2rem)] gap-1">
                          {t.status === "pending" && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="col-start-1 size-8"
                              onClick={() => setTaskStatus(t, "in_progress")}
                              aria-label="Start"
                            >
                              <Play />
                            </Button>
                          )}
                          {!closed && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="col-start-2 size-8 text-success"
                              onClick={() => setTaskStatus(t, "completed")}
                              aria-label="Complete"
                            >
                              <CheckCircle2 />
                            </Button>
                          )}
                          {!closed && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="col-start-3 size-8"
                              onClick={() => setTaskStatus(t, "cancelled")}
                              aria-label="Cancel task"
                            >
                              <XCircle />
                            </Button>
                          )}
                          {closed && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="col-start-2 size-8"
                              onClick={() => setTaskStatus(t, "pending")}
                              aria-label="Reopen"
                            >
                              <Circle />
                            </Button>
                          )}
                          {t.kind === "manual" && (me.isAdmin || t.created_by === me.id) && (
                            <Button
                              size="icon"
                              variant="ghost"
                              className="col-start-4 size-8 text-destructive"
                              onClick={() => setDel(t)}
                              aria-label="Delete"
                            >
                              <Trash2 />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-col gap-2 border-t px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span className="text-muted-foreground">{q.data?.count ?? 0} tasks</span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page + 1 >= pages}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </div>
      )}
      <TaskDialog
        open={dlg.open}
        onOpenChange={(o) => setDlg((d) => ({ ...d, open: o }))}
        task={dlg.task}
        customerName={names.data?.get(dlg.task?.lead_id ?? "") ?? null}
        leadId={dlg.task?.lead_id ?? null}
      />
      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete task?</AlertDialogTitle>
            <AlertDialogDescription>{del?.title}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => del && remove(del)}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ActivitiesTab() {
  const { data: people = [] } = usePeople();
  const peopleMap = usePeopleMap();
  const [type, setType] = useState<ActivityType | "all">("all");
  const [user, setUser] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const q = useQuery({
    queryKey: ["activities", { type, user, page }],
    placeholderData: (p) => p,
    queryFn: async () => {
      let query = supabase.from("lead_activities").select("*", { count: "exact" });
      if (type !== "all") query = query.eq("type", type);
      if (user) query = query.eq("user_id", user);
      const { data, error, count } = await query
        .order("occurred_at", { ascending: false })
        .range(page * 50, page * 50 + 49);
      if (error) throw error;
      return { rows: data ?? [], count: count ?? 0 };
    },
  });
  const names = useLeadNames([...new Set((q.data?.rows ?? []).map((r) => r.lead_id))]);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap">
        <div className="min-w-0 sm:w-44">
          <Select
            value={type}
            onValueChange={(v) => {
              setType(v as ActivityType | "all");
              setPage(0);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {(Object.keys(ACTIVITY_LABEL) as ActivityType[]).map((t) => (
                <SelectItem key={t} value={t}>
                  {ACTIVITY_LABEL[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 sm:w-56">
          <PersonSelect
            people={people}
            value={user}
            onChange={(v) => {
              setUser(v);
              setPage(0);
            }}
            allowNone
            noneLabel="Everyone"
          />
        </div>
      </div>
      {q.error ? (
        <ErrorState error={q.error} />
      ) : q.isLoading ? (
        <Loading />
      ) : (
        <div className="divide-y rounded-xl border bg-card">
          {(q.data?.rows ?? []).length === 0 && (
            <p className="p-8 text-center text-sm text-muted-foreground">No activity yet.</p>
          )}
          {(q.data?.rows ?? []).map((a) => (
            <div
              key={a.id}
              className="grid grid-cols-1 items-start gap-2 p-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-3"
            >
              <Badge variant="secondary" className="mt-0.5 shrink-0">
                {ACTIVITY_LABEL[a.type]}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="text-sm">{a.description}</p>
                <p className="text-xs text-muted-foreground">
                  <Link
                    to="/leads/$leadId"
                    params={{ leadId: a.lead_id }}
                    className="text-primary hover:underline"
                  >
                    {names.data?.get(a.lead_id) ?? "Lead"}
                  </Link>
                  {" · "}
                  {personName(peopleMap.get(a.user_id ?? ""))} · {fmtDate(a.occurred_at, true)}
                </p>
              </div>
            </div>
          ))}
          <div className="flex justify-end gap-2 p-2.5">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={(page + 1) * 50 >= (q.data?.count ?? 0)}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
