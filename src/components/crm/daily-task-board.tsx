import { useEffect, useState, useSyncExternalStore } from "react";
import { useQueries, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { ListChecks, Plus } from "lucide-react";
import { useMe } from "@/hooks/use-me";
import { personName, usePeopleMap } from "@/hooks/use-directory";
import { supabase } from "@/integrations/supabase/client";
import { crmRpc, dhakaDate, dhakaTime } from "@/lib/customer-workflows";
import { TASK_STATUSES } from "@/lib/crm";
import {
  DAILY_TASK_PAGE_SIZE,
  nextDhakaMidnight,
  taskCompletionPercentage,
  type DailyTaskDay,
  type DailyTaskFilter,
  type DailyTaskProgress,
  type DailyTaskScope,
} from "@/lib/daily-task-progress";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PriorityBadge } from "./common";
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

function ProgressRing({
  percent,
  known,
  complete,
}: {
  percent: number;
  known: boolean;
  complete: boolean;
}) {
  return (
    <div
      role="img"
      aria-label={known ? `${percent}% complete` : "Progress unavailable"}
      className="relative grid size-10 shrink-0 place-items-center text-[10px] font-semibold tabular-nums sm:size-12 sm:text-xs"
    >
      <svg className="absolute inset-0 size-full -rotate-90" viewBox="0 0 40 40" aria-hidden="true">
        <circle
          cx="20"
          cy="20"
          r="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          className="text-muted"
        />
        <circle
          cx="20"
          cy="20"
          r="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          pathLength="100"
          strokeDasharray={`${percent} 100`}
          className={complete ? "text-success" : "text-primary"}
        />
      </svg>
      {known ? `${percent}%` : "—"}
    </div>
  );
}

export function DailyTaskBoard({
  savedScope,
  onScopeChange,
}: {
  savedScope: DailyTaskScope;
  onScopeChange: (scope: DailyTaskScope) => void;
}) {
  const me = useMe();
  const canManage = me.isAdmin || me.isManager;
  const wide = useSyncExternalStore(subscribeToWideMap, isWideMap, () => false);
  const scope = canManage ? savedScope : "mine";
  const [day, setDay] = useState<DailyTaskDay>("today");
  const [calendar, setCalendar] = useState(dhakaDate);
  const [open, setOpen] = useState(false);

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

  const days = ["today", "yesterday"] as const;
  const keyFor = (day: DailyTaskDay) =>
    ["map-tasks", "daily", me.profile.organization_id, me.id, calendar, day, scope] as const;
  const results = useQueries({
    queries: days.map((day) => ({
      queryKey: keyFor(day),
      queryFn: () =>
        crmRpc<DailyTaskProgress>("crm_daily_task_progress", { _day: day, _scope: scope }),
      staleTime: 30_000,
    })),
  });
  const percent = results[0]?.data ? taskCompletionPercentage(results[0].data) : null;
  const bounds = results.map((result, index) => ({
    day: days[index]!,
    data: result.data,
    error: result.isError,
    retry: () => void result.refetch(),
  }));
  const openDay = (nextDay: DailyTaskDay) => {
    setDay(nextDay);
    setOpen(true);
  };
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <div className="hidden space-y-1.5 map-wide:block">
        {bounds.map((item) => (
          <TaskSummaryCard key={item.day} {...item} onOpen={() => openDay(item.day)} />
        ))}
      </div>
      <SheetTrigger asChild>
        <Button
          size="icon"
          variant="secondary"
          className={cn(MAP_CONTROL, "pointer-events-auto justify-self-end map-wide:hidden")}
          aria-label={percent != null ? `Daily Tasks, today ${percent}% complete` : "Daily Tasks"}
          onClick={() => setDay("today")}
        >
          <ListChecks aria-hidden="true" />
          {percent != null && (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 rounded-full bg-primary px-1 text-[9px] font-medium leading-4 text-primary-foreground ring-1 ring-card"
            >
              {percent}%
            </span>
          )}
        </Button>
      </SheetTrigger>
      {open && (
        <DailyTaskDetails
          key={keyFor(day).join(":")}
          queryKey={keyFor(day)}
          day={day}
          scope={scope}
          changeDay={setDay}
          changeScope={onScopeChange}
          summary={results[day === "today" ? 0 : 1]?.data}
          overview={
            !wide ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {bounds.map((item) => (
                  <TaskSummaryCard key={item.day} {...item} onOpen={() => setDay(item.day)} />
                ))}
              </div>
            ) : null
          }
          mobile={!wide}
        />
      )}
    </Sheet>
  );
}

function TaskSummaryCard({
  day,
  data,
  error,
  retry,
  onOpen,
}: {
  day: DailyTaskDay;
  data?: DailyTaskProgress | undefined;
  error: boolean;
  retry: () => void;
  onOpen: () => void;
}) {
  const title = day === "today" ? "Today’s Tasks" : "Yesterday’s Tasks";
  return (
    <section
      aria-label={title}
      className="pointer-events-auto flex min-w-0 items-center gap-2 rounded-lg border bg-card p-2 shadow-sm"
    >
      <ProgressRing
        percent={data ? taskCompletionPercentage(data) : 0}
        known={!!data}
        complete={!!data?.total && data.total === data.completed}
      />
      <div className="min-w-0 flex-1 text-xs" aria-live="polite">
        <h2 className="font-semibold">{title}</h2>
        {data?.date && (
          <time dateTime={data.date} className="text-[10px] text-muted-foreground">
            {data.date}
          </time>
        )}
        {error ? (
          <button type="button" onClick={retry} className="block text-destructive underline">
            Tasks unavailable · Retry
          </button>
        ) : data ? (
          <p className="text-muted-foreground">
            {data.completed}/{data.total} completed · {data.total - data.completed}{" "}
            {day === "today" ? "remaining" : "unfinished"}
          </p>
        ) : (
          <p className="text-muted-foreground">Loading tasks…</p>
        )}
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 shrink-0 px-2 text-[11px]"
        aria-label={`View ${title}`}
        onClick={onOpen}
      >
        View Tasks
      </Button>
    </section>
  );
}

function DailyTaskDetails({
  queryKey,
  day,
  scope,
  changeDay,
  changeScope,
  summary,
  overview,
  mobile,
}: {
  queryKey: readonly string[];
  day: DailyTaskDay;
  scope: DailyTaskScope;
  changeDay: (day: DailyTaskDay) => void;
  changeScope: (scope: DailyTaskScope) => void;
  summary: DailyTaskProgress | undefined;
  overview: React.ReactNode;
  mobile: boolean;
}) {
  const me = useMe();
  const qc = useQueryClient();
  const people = usePeopleMap();
  const [employee, setEmployee] = useState<string | null>(null);
  const [filter, setFilter] = useState<DailyTaskFilter>("all");
  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<Task | "new" | null>(null);

  const query = useQuery({
    queryKey: [...queryKey, filter, employee, page],
    queryFn: () =>
      crmRpc<DailyTaskProgress>("crm_daily_task_progress", {
        _day: day,
        _scope: scope,
        _view: filter === "overdue" ? "overdue" : "daily",
        _employee: employee,
        _status: filter === "overdue" ? "all" : filter,
        _offset: page * DAILY_TASK_PAGE_SIZE,
      }),
  });
  const progress = query.data ?? summary;
  const percent = progress ? taskCompletionPercentage(progress) : 0;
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

  return (
    <SheetContent
      side={mobile ? "bottom" : "right"}
      className={cn(
        "pb-[max(1rem,env(safe-area-inset-bottom))]",
        mobile ? "max-h-[85dvh] rounded-t-xl p-4" : "sm:max-w-lg",
      )}
    >
      <SheetTitle className="pr-8">Daily Tasks</SheetTitle>
      <SheetDescription className="mt-1">
        {progress?.date ?? "Loading task schedule"}
      </SheetDescription>
      <div className="mt-3 space-y-4">
        {overview}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DayTabs day={day} change={changeDay} />
          <Button size="sm" onClick={() => setEditor("new")}>
            <Plus /> Add Task
          </Button>
        </div>
        {(me.isAdmin || me.isManager) && (
          <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
            Task scope
            <select
              value={scope}
              onChange={(event) =>
                changeScope(event.target.value === "managed" ? "managed" : "mine")
              }
              className="h-9 rounded-md border bg-background px-2"
            >
              <option value="mine">My Tasks</option>
              <option value="managed">{me.isAdmin ? "All Tasks" : "Team Tasks"}</option>
            </select>
          </label>
        )}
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
          {query.data?.rows.map(({ task, customer, due_at, status, assignee }) => (
            <li key={task.id} className="space-y-2 rounded-lg border p-3 text-sm">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  className="min-w-0 break-words text-left font-medium hover:underline"
                  onClick={() => setEditor(task)}
                >
                  {task.title}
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
              {task.status !== "cancelled" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate(task)}
                >
                  {task.status === "completed" ? "Reopen" : "Complete"}
                </Button>
              )}
            </li>
          ))}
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
      {editor && (
        <TaskDialog
          open
          onOpenChange={(value) => {
            if (!value) setEditor(null);
          }}
          task={editor === "new" ? null : editor}
          useDhakaSchedule
        />
      )}
    </SheetContent>
  );
}
