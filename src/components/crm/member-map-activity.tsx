import { displayTaskTitle } from "@/lib/task-display";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe } from "@/hooks/use-me";
import { crmRpc, dhakaDate, dhakaTime } from "@/lib/customer-workflows";
import { type DailyTaskProgress, taskCompletionPercentage } from "@/lib/daily-task-progress";
import { securedMoney } from "@/lib/secured-money";

type Summary = {
  created: number;
  assigned: number;
  visits: number;
  sales: string;
  tasks: number;
  eligible: number;
  completed: number;
  opportunities: number;
};
const sections = {
  visits: "Recent customer visits",
  created: "Created leads",
  assigned: "Assigned leads",
  sales: "Sales history",
  opportunities: "Sales pipeline",
  activity: "Recent business activity",
};
type Section = keyof typeof sections;
type Row = { id: string; lead_id: string; title: string; detail: string; stamp: string };

export function MemberMapActivity({
  employee,
  onLead,
}: {
  employee: string;
  onLead: (id: string) => void;
}) {
  const today = dhakaDate();
  const [range, setRange] = useState("month");
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  const weekStart = new Date(today + "T00:00:00Z");
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
  const from =
    range === "today"
      ? today
      : range === "week"
        ? weekStart.toISOString().slice(0, 10)
        : range === "month"
          ? today.slice(0, 7) + "-01"
          : customFrom;
  const to = range === "custom" ? customTo : today;
  const enabled =
    !!from &&
    !!to &&
    Date.parse(to) >= Date.parse(from) &&
    Date.parse(to) - Date.parse(from) <= 366 * 86400000;
  const me = useMe();
  const key = ["crm-member-activity", me.id, employee, from, to];
  const summary = useQuery({
    queryKey: [...key, "summary"],
    enabled,
    queryFn: ({ signal }) =>
      crmRpc<Summary>("crm_member_activity", { _employee: employee, _from: from, _to: to }, signal),
  });
  const counts = summary.data;
  return (
    <div className="space-y-4 border-t pt-4 text-sm">
      <label className="grid gap-1 font-medium">
        Performance period
        <select
          value={range}
          onChange={(e) => setRange(e.target.value)}
          className="h-9 rounded-md border bg-background px-2"
        >
          <option value="today">Today</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="custom">Custom dates</option>
        </select>
      </label>
      {range === "custom" && (
        <div className="grid grid-cols-2 gap-1">
          <Input
            type="date"
            aria-label="From date"
            value={customFrom}
            onChange={(e) => setCustomFrom(e.target.value)}
          />
          <Input
            type="date"
            aria-label="To date"
            value={customTo}
            onChange={(e) => setCustomTo(e.target.value)}
          />
        </div>
      )}
      {counts && (
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-muted/40 p-3">
          {[
            ["Created leads", counts.created],
            ["Assigned leads", counts.assigned],
            ["Visits", counts.visits],
            ["Confirmed sales", securedMoney(counts.sales)],
            ["Active tasks", counts.tasks],
            [
              "Task completion",
              `${taskCompletionPercentage({ total: counts.eligible, completed: counts.completed })}%`,
            ],
            ["Active opportunities", counts.opportunities],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0 [overflow-wrap:anywhere]">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-base font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!enabled && <p role="alert">Choose a date range within one year.</p>}
      {summary.isError && <p role="alert">Employee summary unavailable.</p>}
      <MemberTaskDay employee={employee} day="today" />
      <MemberTaskDay employee={employee} day="yesterday" />
      {enabled &&
        (Object.keys(sections) as Section[]).map((section) => (
          <MemberActivitySection
            key={section}
            employee={employee}
            section={section}
            from={from}
            to={to}
            onLead={onLead}
          />
        ))}
    </div>
  );
}

function MemberTaskDay({ employee, day }: { employee: string; day: "today" | "yesterday" }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const me = useMe();
  const data = useQuery({
    queryKey: ["map-tasks", "member", me.id, employee, day, page],
    enabled: open,
    queryFn: ({ signal }) =>
      crmRpc<DailyTaskProgress>(
        "crm_daily_task_progress",
        {
          _day: day,
          _scope: employee === me.id ? "mine" : "managed",
          _view: "daily",
          _employee: employee === me.id ? null : employee,
          _offset: page * 30,
        },
        signal,
      ),
  });
  return (
    <details className="border-t pt-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">
        {day === "today" ? "Today’s tasks" : "Yesterday’s tasks"}
      </summary>
      {open && data.isPending && <p>Loading tasks…</p>}
      {data.isError && <p role="alert">Tasks unavailable.</p>}
      {data.data && (
        <>
          <p className="mt-1 text-muted-foreground">
            {data.data.completed} of {data.data.total} complete
          </p>
          <ul className="mt-1 divide-y">
            {data.data.rows.map((r) => (
              <li key={r.task.id} className="py-1 [overflow-wrap:anywhere]">
                {displayTaskTitle(r.task, r.customer)} · {r.status.replace("_", " ")}
              </li>
            ))}
          </ul>
          {(page > 0 || (page + 1) * 30 < data.data.matching) && (
            <div className="flex justify-between">
              <Button variant="ghost" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={(page + 1) * 30 >= data.data.matching}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </details>
  );
}

function MemberActivitySection({
  employee,
  section,
  from,
  to,
  onLead,
}: {
  employee: string;
  section: Section;
  from: string;
  to: string;
  onLead: (id: string) => void;
}) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const data = useQuery({
    queryKey: ["crm-member-activity", me.id, employee, from, to, section, page],
    enabled: open,
    queryFn: ({ signal }) =>
      crmRpc<Row[]>(
        "crm_member_activity",
        {
          _employee: employee,
          _from: from,
          _to: to,
          _section: section,
          _offset: page * 10,
        },
        signal,
      ),
  });
  return (
    <details className="border-t pt-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{sections[section]}</summary>
      {open && data.isPending && <p>Loading activity…</p>}
      {data.isError && <p role="alert">Activity unavailable.</p>}
      {data.isSuccess && !data.data.length && (
        <p className="mt-1 text-muted-foreground">No activity in this period.</p>
      )}
      <ul className="mt-1 divide-y">
        {data.data?.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="block w-full rounded px-1 py-1.5 text-left hover:bg-accent [overflow-wrap:anywhere]"
              onClick={() => onLead(row.lead_id)}
            >
              <span className="block font-medium">{row.title}</span>
              <span className="text-muted-foreground">
                {section === "sales" ? securedMoney(row.detail) : row.detail.replaceAll("_", " ")} ·{" "}
                {dhakaTime(row.stamp, true)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {(page > 0 || data.data?.length === 10) && (
        <div className="flex justify-between">
          <Button variant="ghost" size="sm" disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={data.data?.length !== 10}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </details>
  );
}

type TeamActivity = {
  id: string;
  completed: number;
  total: number;
  visits: number;
  created_leads: number;
  sales_total: string;
  pipeline_total: string;
  location_at: string | null;
};
export function ReportingTeamActivity({
  manager,
  names,
}: {
  manager: string;
  names: ReadonlyMap<string, string>;
}) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const team = useQuery({
    queryKey: ["crm-member-activity", me.id, "team", manager, dhakaDate()],
    enabled: open,
    queryFn: ({ signal }) =>
      crmRpc<TeamActivity[]>("crm_reporting_team_today", { _manager: manager }, signal),
  });
  return (
    <details
      className="border-t pt-2 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">Team activity today</summary>
      {open && team.isPending && <p>Loading team activity…</p>}
      {team.isError && <p role="alert">Team activity unavailable.</p>}
      <ul className="divide-y">
        {team.data?.map((p) => (
          <li key={p.id} className="space-y-1 py-2 [overflow-wrap:anywhere]">
            <p className="font-medium">{names.get(p.id) ?? "Employee"}</p>
            <p>
              {taskCompletionPercentage(p)}% complete · {p.visits} visits · {p.created_leads} new
              leads
            </p>
            <p>
              Sales {securedMoney(p.sales_total)} · Pipeline {securedMoney(p.pipeline_total)}
            </p>
            <p className="text-muted-foreground">
              {p.location_at
                ? `Location updated ${dhakaTime(p.location_at, true)}`
                : "No location available"}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
