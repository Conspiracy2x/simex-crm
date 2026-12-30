import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueries, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Check, ListChecks, Plus } from "lucide-react";
import { useMe } from "@/hooks/use-me";
import { personName, usePeopleMap } from "@/hooks/use-directory";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc, dhakaDate, dhakaTime } from "@/lib/customer-workflows";
import { TASK_STATUSES } from "@/lib/crm";
import {
  completedAfterTaskDay,
  DAILY_TASK_PAGE_SIZE,
  orderDailyTaskRows,
  nextDhakaMidnight,
  taskCompletionPercentage,
  type DailyTaskDay,
  type DailyTaskFilter,
  type DailyTaskProgress,
  type DailyTaskScope,
  type DailyTaskRow,
} from "@/lib/daily-task-progress";
import { cn } from "@/lib/utils";
import { displayTaskTitle, linkedCustomerName, usableCustomerName } from "@/lib/task-display";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fmtDate, PriorityBadge } from "./common";
import { PersonAvatar } from "./person-avatar";
import { MAP_CONTROL } from "./map-floating-controls";
import { TaskDialog, type Task } from "./task-dialog";

// Match the map-wide media rule so short touch viewports stay compact in landscape.
const wideMapQuery = "(width >= 48rem) and ((height > 31.25rem) or (pointer: fine))";

function subscribeToWideMap(change: () => void) {
  const media = window.matchMedia(wideMapQuery);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}

function isWideMap() {
  return window.matchMedia(wideMapQuery).matches;
}

async function loadDailyTaskProgress(args: Record<string, unknown>) {
  const progress = await crmRpc<DailyTaskProgress>("crm_daily_task_progress", args);
  const ids = [
    ...new Set(
      progress.rows
        .filter((row) => row.task.kind === "site_visit" && !usableCustomerName(row.customer))
        .flatMap((row) => (row.task.lead_id ? [row.task.lead_id] : [])),
    ),
  ];
  if (!ids.length) return progress;
  // A second RLS-protected lookup can recover a real lead name when legacy company_name is "None".
  const { data, error } = await supabase.from("leads").select("id,name,company_name").in("id", ids);
  if (error) return progress;
  const names = new Map((data ?? []).map((lead) => [lead.id, linkedCustomerName(lead)]));
  return {
    ...progress,
    rows: progress.rows.map((row) => ({
      ...row,
      customer: usableCustomerName(row.customer) ?? names.get(row.task.lead_id ?? "") ?? null,
    })),
  };
}

const views: { id: DailyTaskFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "completed", label: "Completed" },
  { id: "overdue", label: "Overdue" },
];

function DayTabs({ day, change }: { day: DailyTaskDay; change: (day: DailyTaskDay) => void }) {
  return (
    <Tabs
      value={day}
      onValueChange={(value) => change(value === "yesterday" ? "yesterday" : "today")}
    >
      <TabsList aria-label="Task day" className="h-8">
        <TabsTrigger value="today" className="px-2 text-xs">
          Today
        </TabsTrigger>
        <TabsTrigger value="yesterday" className="px-2 text-xs">
          Yesterday
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

type TaskActions = {
  edit: (task: Task | "new", customer?: string | null) => void;
  toggle: (task: Task) => void;
  canToggle: (task: Task) => boolean;
  busy: boolean;
};

const days = ["today", "yesterday"] as const;
const titleFor = (day: DailyTaskDay) => (day === "today" ? "Today’s Tasks" : "Yesterday’s Tasks");
const shortDate = (day: string) => fmtDate(`${day}T12:00:00`);
const mobileTaskSheet = "max-h-[85dvh] rounded-t-xl p-4 pb-[max(1rem,env(safe-area-inset-bottom))]";

export function DailyTaskBoard({ previewLimit = 5 }: { previewLimit?: number }) {
  const me = useMe();
  const canManage = me.isAdmin || me.isManager;
  const wide = useSyncExternalStore(subscribeToWideMap, isWideMap, () => false);
  const scope: DailyTaskScope = canManage ? "managed" : "mine";
  const [day, setDay] = useState<DailyTaskDay>("today");
  const [calendar, setCalendar] = useState(dhakaDate);
  const [sheet, setSheet] = useState<"overview" | "details" | null>(null);
  const [editor, setEditor] = useState<Task | "new" | null>(null);
  const [editorCustomer, setEditorCustomer] = useState<string | null>(null);
  const qc = useQueryClient();
  const saving = useRef(false);
  const mutation = useMutation({
    mutationFn: async (task: Task) => {
      const status = task.status === "completed" ? "pending" : "completed";
      const { error, data } = await supabase
        .from("tasks")
        .update({ status })
        .eq("id", task.id)
        .eq("status", task.status)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This task changed or is no longer available.");
    },
    onError: () => toast.error("Couldn’t update the task. The list will refresh."),
    onSettled: () =>
      Promise.all(
        ["tasks", "lead-detail", "map-tasks"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });
  // The existing RPC scopes managed rows to the caller's team. The write itself remains under RLS.
  const canToggle = (task: Task) =>
    task.status !== "cancelled" &&
    (me.isAdmin ||
      task.assigned_to === me.id ||
      (me.isManager && scope === "managed" && !!task.assigned_to));
  const actions: TaskActions = {
    edit: (task, customer) => {
      setEditorCustomer(customer ?? null);
      setEditor(task);
    },
    canToggle,
    busy: mutation.isPending,
    toggle: (task) => {
      if (saving.current || !canToggle(task)) return;
      saving.current = true;
      void mutation
        .mutateAsync(task)
        .catch(() => undefined)
        .finally(() => {
          saving.current = false;
        });
    },
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      const now = new Date();
      setCalendar(dhakaDate(now));
      timer = setTimeout(update, Math.max(25, nextDhakaMidnight(now) - now.getTime()));
    }
    update();
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const keyFor = (day: DailyTaskDay) =>
    ["map-tasks", "daily", me.profile.organization_id, me.id, calendar, day, scope] as const;
  // Fetch both first pages so a day with many early completed tasks still shows unfinished work first.
  const results = useQueries({
    queries: days.flatMap((day) =>
      (["pending", "completed"] as const).map((status) => ({
        queryKey: [...keyFor(day), "preview", status],
        queryFn: () =>
          loadDailyTaskProgress({
            _day: day,
            _scope: scope,
            _view: "daily",
            _status: status,
          }),
        staleTime: 30_000,
      })),
    ),
  });
  const percent = results[0]?.data ? taskCompletionPercentage(results[0].data) : null;
  const openDay = (nextDay: DailyTaskDay) => {
    setDay(nextDay);
    setSheet("details");
  };
  const renderDays = (limit?: number) =>
    days.map((day, index) => {
      const pending = results[index * 2]!;
      const completed = results[index * 2 + 1]!;
      const rows = new Map((pending.data?.rows ?? []).map((row) => [row.task.id, row]));
      if (completed.data?.date === pending.data?.date) {
        for (const row of completed.data?.rows ?? []) {
          if (!rows.has(row.task.id)) rows.set(row.task.id, row);
        }
      }
      return (
        <TaskDayCard
          key={`${calendar}:${day}`}
          day={day}
          data={pending.data}
          rows={orderDailyTaskRows([...rows.values()])}
          loading={pending.isPending || completed.isPending}
          error={pending.isError || completed.isError}
          retry={() => {
            void pending.refetch();
            void completed.refetch();
          }}
          onOpen={() => openDay(day)}
          actions={actions}
          previewLimit={limit}
        />
      );
    });
  return (
    <>
      <Sheet open={sheet !== null} onOpenChange={(open) => setSheet(open ? "overview" : null)}>
        <div className="map-dashboard-task-preview hidden min-w-0 space-y-2 map-wide:block">
          {wide && renderDays(previewLimit)}
        </div>
        <SheetTrigger asChild>
          <Button
            size="icon"
            variant="secondary"
            className={cn(
              MAP_CONTROL,
              "map-mobile-shortcut pointer-events-auto justify-self-end map-wide:hidden",
              percent != null && "map-task-shortcut",
            )}
            aria-label={percent != null ? `Daily Tasks, today ${percent}% complete` : "Daily Tasks"}
          >
            <ListChecks aria-hidden="true" />
            {percent != null && (
              <span
                aria-hidden="true"
                className="text-[11px] font-medium tabular-nums text-primary"
              >
                {percent}%
              </span>
            )}
          </Button>
        </SheetTrigger>
        <SheetContent
          side={wide ? "right" : "bottom"}
          className={cn(
            "pb-[max(1rem,env(safe-area-inset-bottom))]",
            wide ? "sm:max-w-lg" : cn(mobileTaskSheet, "h-[85dvh]"),
          )}
        >
          {sheet === "overview" ? (
            <>
              <SheetTitle>Daily Tasks</SheetTitle>
              <SheetDescription className="sr-only">
                Today’s and yesterday’s scheduled tasks
              </SheetDescription>
              <div className="mt-3 space-y-3">{renderDays()}</div>
            </>
          ) : (
            <DailyTaskDetails
              queryKeys={days.map(keyFor)}
              day={day}
              scope={scope}
              changeDay={setDay}
              summary={results[day === "today" ? 0 : 2]?.data}
              mobile={!wide}
              backToOverview={() => setSheet("overview")}
              actions={actions}
            />
          )}
        </SheetContent>
      </Sheet>
      {editor && (
        <TaskDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditor(null);
          }}
          task={editor === "new" ? null : editor}
          customerName={editorCustomer}
          useDhakaSchedule
        />
      )}
    </>
  );
}

function TaskDayCard({
  day,
  data,
  rows,
  loading,
  error,
  retry,
  onOpen,
  actions,
  previewLimit,
}: {
  day: DailyTaskDay;
  data: DailyTaskProgress | undefined;
  rows: DailyTaskRow[];
  loading: boolean;
  error: boolean;
  retry: () => void;
  onOpen: () => void;
  actions: TaskActions;
  previewLimit: number | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const title = titleFor(day);
  const percent = data ? taskCompletionPercentage(data) : 0;
  const visible = rows.slice(0, previewLimit ?? (expanded ? 10 : 5));
  return (
    <section
      aria-label={title}
      className="map-dashboard-task-card map-dashboard-surface pointer-events-auto min-w-0 px-3 py-2"
    >
      <div className="map-task-heading flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <h2 className="text-sm font-medium">{title}</h2>
        {data?.date && (
          <time dateTime={data.date} className="text-[11px] text-muted-foreground">
            {shortDate(data.date)}
          </time>
        )}
      </div>
      {data && data.total > 0 && (
        <div className="map-task-progress mt-1.5 space-y-1 text-[11px]" aria-live="polite">
          <div className="flex justify-between gap-2 tabular-nums">
            <span className="text-muted-foreground">
              {data.completed} of {data.total} completed
            </span>
            <span className="font-medium">{percent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label={`${title} completion`}
            aria-valuenow={percent}
            className="h-0.5 rounded-full bg-muted"
          >
            <div
              className={cn(
                "h-full rounded-full",
                data.completed === data.total ? "bg-success" : "bg-primary",
              )}
              style={{ width: `${percent}%` }}
            />
          </div>
        </div>
      )}
      {error ? (
        <button
          type="button"
          onClick={retry}
          className="map-task-state mt-2 text-xs text-destructive underline"
        >
          Tasks unavailable · Retry
        </button>
      ) : loading ? (
        <p className="map-task-state mt-2 text-xs text-muted-foreground" role="status">
          Loading tasks…
        </p>
      ) : !data?.total ? (
        <p className="map-task-state mt-2 text-xs text-muted-foreground">No tasks scheduled</p>
      ) : visible.length ? (
        <ul
          className={cn(
            "map-task-rows mt-1 divide-y divide-border/60",
            previewLimit == null && expanded && "max-h-56 overflow-y-auto",
          )}
        >
          {visible.map((row) => (
            <CompactTaskRow
              key={row.task.id}
              row={row}
              historicalDate={day === "yesterday" ? data.date : undefined}
              actions={actions}
            />
          ))}
        </ul>
      ) : null}
      <div className="map-task-actions flex min-h-7 flex-wrap items-center justify-between gap-x-3 text-xs">
        {day === "today" && (
          <Button
            type="button"
            size="sm"
            variant="link"
            className="h-8 p-0 font-medium"
            onClick={() => actions.edit("new")}
          >
            Add Task
          </Button>
        )}
        <div className="ml-auto flex items-center gap-3">
          {!error && !loading && previewLimit == null && rows.length > 5 && (
            <Button
              type="button"
              size="sm"
              variant="link"
              className="h-8 p-0 font-medium"
              aria-expanded={expanded}
              onClick={() => (expanded && rows.length > 10 ? onOpen() : setExpanded(!expanded))}
            >
              {expanded && rows.length <= 10 ? "Show Less" : "Show More"}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="link"
            className="h-8 p-0 font-medium"
            aria-label={`View all ${title}`}
            onClick={onOpen}
          >
            {previewLimit != null && (data?.total ?? 0) > 0
              ? `View All (${data?.total})`
              : "View All"}
          </Button>
        </div>
      </div>
    </section>
  );
}

function CompactTaskRow({
  row,
  historicalDate,
  actions,
}: {
  row: DailyTaskRow;
  historicalDate: string | undefined;
  actions: TaskActions;
}) {
  const { task, status, customer, due_at, assignee } = row;
  const people = usePeopleMap();
  const person = assignee ? people.get(assignee) : undefined;
  const responsible = assignee ? personName(person) : "Unassigned";
  const complete = status === "completed";
  const marker = (
    <span
      className={cn(
        "grid size-4 place-items-center rounded-full border",
        complete ? "border-success/40 bg-success/10 text-success" : "border-muted-foreground/60",
      )}
    >
      {complete && <Check aria-hidden="true" className="size-3" />}
    </span>
  );
  const later = historicalDate && completedAfterTaskDay(row, historicalDate);
  const label = complete ? "Completed" : status === "in_progress" ? "In progress" : "Unfinished";
  return (
    <li className="map-task-row flex min-w-0 items-center gap-1 py-1">
      {!historicalDate && actions.canToggle(task) ? (
        <button
          type="button"
          className="grid size-9 shrink-0 place-items-center rounded focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`${complete ? "Reopen" : "Complete"} ${displayTaskTitle(task, customer)}`}
          title={complete ? "Reopen task" : "Mark complete"}
          disabled={actions.busy}
          onClick={() => actions.toggle(task)}
        >
          {marker}
        </button>
      ) : (
        <span
          className="grid size-9 shrink-0 place-items-center"
          role="img"
          aria-label={label}
          title={label}
        >
          {marker}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className={cn(
            "map-task-title block max-w-full break-words text-left text-xs font-medium hover:underline",
            complete && "text-muted-foreground line-through",
          )}
          title={displayTaskTitle(task, customer)}
          onClick={() => actions.edit(task, customer)}
        >
          {displayTaskTitle(task, customer)}
        </button>
        <p
          className="map-task-meta mt-0.5 flex flex-wrap gap-x-1.5 text-[11px] leading-tight text-muted-foreground"
          title={[
            customer,
            due_at && dhakaTime(due_at),
            task.kind === "site_visit" && "Visit task",
            status === "in_progress" && !later && "In progress",
            later && "Completed today",
            task.priority === "urgent"
              ? "Urgent"
              : task.priority === "high"
                ? "High priority"
                : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <span
            className="map-task-assignee inline-flex min-w-0 items-center gap-1"
            title={responsible}
          >
            {assignee && (
              <PersonAvatar person={person} className="size-4" fallbackClassName="text-[8px]" />
            )}
            <span className="min-w-0 truncate">{responsible}</span>
          </span>
          {customer && task.kind !== "site_visit" && (
            <span className="min-w-0 [overflow-wrap:anywhere]">{customer}</span>
          )}
          {due_at && <time dateTime={due_at}>{dhakaTime(due_at)}</time>}
          {task.kind === "site_visit" && <span>Visit task</span>}
          {!later && <span>{label}</span>}
          {later && (
            <span title="Unfinished at the end of this day" className="text-success">
              Completed today
            </span>
          )}
          {(task.priority === "urgent" || task.priority === "high") && (
            <span className={task.priority === "urgent" ? "text-destructive" : "text-warning"}>
              {task.priority === "urgent" ? "Urgent" : "High priority"}
            </span>
          )}
        </p>
      </div>
    </li>
  );
}

function DailyTaskDetails({
  queryKeys,
  day,
  scope,
  changeDay,
  summary,
  backToOverview,
  mobile,
  actions,
}: {
  queryKeys: readonly (readonly string[])[];
  day: DailyTaskDay;
  scope: DailyTaskScope;
  changeDay: (day: DailyTaskDay) => void;
  summary: DailyTaskProgress | undefined;
  backToOverview: () => void;
  actions: TaskActions;
  mobile: boolean;
}) {
  const me = useMe();
  const people = usePeopleMap();
  const [employee, setEmployee] = useState<string | null>(null);
  const [filter, setFilter] = useState<DailyTaskFilter>("all");
  const [page, setPage] = useState(0);

  // Both days share the mounted panel and independently cache the matching filtered results.
  const dayQueries = useQueries({
    queries: days.map((taskDay, index) => ({
      queryKey: [...queryKeys[index]!, filter, employee, page],
      queryFn: () =>
        loadDailyTaskProgress({
          _day: taskDay,
          _scope: scope,
          _view: filter === "overdue" ? "overdue" : "daily",
          _employee: employee,
          _status: filter === "overdue" ? "all" : filter,
          _offset: page * DAILY_TASK_PAGE_SIZE,
        }),
      staleTime: 30_000,
    })),
  });
  const query = dayQueries[day === "today" ? 0 : 1]!;
  const progress = query.data ?? summary;
  const percent = progress ? taskCompletionPercentage(progress) : 0;

  return (
    <>
      <SheetTitle className="pr-8">Daily Tasks</SheetTitle>
      <SheetDescription className="mt-1">
        {progress?.date ? shortDate(progress.date) : "Loading task schedule"}
      </SheetDescription>
      <div className="mt-3 space-y-4">
        {mobile && (
          <Button variant="link" size="sm" className="p-0" onClick={backToOverview}>
            Back to both days
          </Button>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DayTabs
            day={day}
            change={(next) => {
              if (next !== day) {
                setPage(0);
                changeDay(next);
              }
            }}
          />
          <Button size="sm" onClick={() => actions.edit("new")}>
            <Plus /> Add Task
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {me.isAdmin
            ? "All company tasks"
            : me.isManager
              ? "Your tasks and reporting team"
              : "Your tasks"}
        </p>
        {progress && (
          <div className="space-y-2 rounded-lg border p-3 text-sm">
            <div className="flex justify-between gap-2">
              <strong>{percent}% complete</strong>
              <span className="tabular-nums">
                {progress.completed} of {progress.total} completed
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Daily task completion"
              aria-valuenow={percent}
              className="h-2 overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  "h-full rounded-full",
                  progress.total > 0 && progress.total === progress.completed
                    ? "bg-success"
                    : "bg-primary",
                )}
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {progress.total} total · {progress.total - progress.completed} remaining
              {!!progress.overdue && ` · ${progress.overdue} overdue`}
            </p>
            {progress.historical_estimate && (
              <p className="text-xs text-muted-foreground">
                Estimated from tracked completion timestamps and existing dates. Earlier reopens or
                schedule changes may be missing.
              </p>
            )}
          </div>
        )}
        {scope === "managed" && !!query.data?.employees.length && (
          <details className="rounded-lg border p-2">
            <summary className="cursor-pointer px-1 text-sm font-medium">
              Employee breakdown
            </summary>
            <ul className="mt-2 space-y-1">
              {query.data.employees.map((entry) => {
                const person = entry.assignee ? people.get(entry.assignee) : undefined;
                const label = person
                  ? personName(person)
                  : entry.assignee
                    ? "Employee"
                    : "Unassigned";
                const content = (
                  <>
                    {entry.assignee && <PersonAvatar person={person} className="size-7 shrink-0" />}
                    <span className="min-w-0 flex-1 break-words">{label}</span>
                    <span className="shrink-0 tabular-nums">
                      {entry.completed}/{entry.total} · {taskCompletionPercentage(entry)}%
                    </span>
                  </>
                );
                return (
                  <li key={entry.assignee ?? "unassigned"}>
                    {entry.assignee ? (
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded p-2 text-left text-sm hover:bg-muted"
                        aria-pressed={employee === entry.assignee}
                        onClick={() => {
                          setEmployee(employee === entry.assignee ? null : entry.assignee);
                          setPage(0);
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 p-2 text-sm">{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
        <div role="group" aria-label="Task status filter" className="flex flex-wrap gap-1">
          {views.map((view) => (
            <Button
              key={view.id}
              variant={filter === view.id ? "secondary" : "ghost"}
              size="sm"
              aria-pressed={filter === view.id}
              onClick={() => {
                setFilter(view.id);
                setPage(0);
              }}
            >
              {view.label}
            </Button>
          ))}
        </div>
        {employee && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setEmployee(null);
              setPage(0);
            }}
          >
            Clear employee filter
          </Button>
        )}
        {query.isError ? (
          <Button variant="outline" onClick={() => void query.refetch()}>
            Couldn’t load task details. Retry
          </Button>
        ) : query.isPending ? (
          <p role="status" className="text-sm">
            Loading tasks…
          </p>
        ) : (
          query.data.rows.length === 0 && (
            <p className="text-sm text-muted-foreground">No tasks in this view.</p>
          )
        )}
        <ul className="space-y-2">
          {orderDailyTaskRows(query.data?.rows ?? []).map(
            ({ task, customer, due_at, status, assignee }) => (
              <li key={task.id} className="space-y-2 rounded-lg border p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    className="min-w-0 break-words text-left font-medium hover:underline"
                    onClick={() => actions.edit(task, customer)}
                  >
                    {displayTaskTitle(task, customer)}
                  </button>
                  <PriorityBadge priority={task.priority} />
                </div>
                {customer && task.lead_id && (
                  <Link
                    to="/leads/$leadId"
                    params={{ leadId: task.lead_id }}
                    className="block break-words text-primary hover:underline"
                  >
                    {customer}
                  </Link>
                )}
                <p className="text-xs text-muted-foreground">
                  {assignee ? personName(people.get(assignee)) : "Unassigned"} ·{" "}
                  {dhakaTime(due_at, true)} ·{" "}
                  {TASK_STATUSES.find((value) => value.value === status)?.label}
                </p>
                {task.created_by && task.created_by !== assignee && people.has(task.created_by) && (
                  <p className="text-xs text-muted-foreground">
                    Created by {personName(people.get(task.created_by))}
                  </p>
                )}
                {(day === "today" || filter === "overdue") && actions.canToggle(task) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={actions.busy}
                    onClick={() => actions.toggle(task)}
                  >
                    {task.status === "completed" ? "Reopen" : "Complete"}
                  </Button>
                )}
              </li>
            ),
          )}
        </ul>
        {(page > 0 || (query.data?.matching ?? 0) > DAILY_TASK_PAGE_SIZE) && (
          <nav aria-label="Task pages" className="flex justify-between gap-2">
            <Button size="sm" variant="outline" disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={(page + 1) * DAILY_TASK_PAGE_SIZE >= (query.data?.matching ?? 0)}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </nav>
        )}
      </div>
    </>
  );
}
