import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
} from "recharts";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { ErrorState, Loading, NONE, fmtDate } from "@/components/crm/common";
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
import { useMe } from "@/hooks/use-me";
import { useTeams } from "@/hooks/use-directory";
import {
  ACTIVITY_LABEL,
  LEAD_STATUSES,
  formatMoney,
  priorityLabel,
  type ActivityType,
  type LeadPriority,
  type LeadStatus,
} from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/reports")({
  head: () => ({
    meta: [
      { title: "Reports · SIMEX CRM" },
      {
        name: "description",
        content: "Pipeline, conversion and team performance from live CRM data.",
      },
      { property: "og:title", content: "Reports · SIMEX CRM" },
      {
        property: "og:description",
        content: "Pipeline, conversion and team performance from live CRM data.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Reports,
});

type Summary = {
  total: number;
  assigned: number;
  unassigned: number;
  new: number;
  qualified: number;
  won: number;
  lost: number;
  pipeline_value: number;
  won_value: number;
  active_employees: number;
  tasks_completed: number;
  tasks_overdue: number;
  visits_completed: number;
  by_status: { status: LeadStatus; count: number }[];
  by_priority: { priority: LeadPriority; count: number }[];
  by_team: { team_id: string | null; team: string; count: number; won: number; lost: number }[];
  by_employee: { user_id: string | null; name: string; count: number; won: number; lost: number }[];
  recent_activities: {
    id: string;
    type: ActivityType;
    description: string;
    occurred_at: string;
    lead_id: string;
    lead_name: string;
    user_name: string | null;
  }[];
};

const PERIODS = [
  { id: "all", label: "All time", since: () => null },
  { id: "30", label: "Last 30 days", since: () => new Date(Date.now() - 30 * 86400_000) },
  { id: "90", label: "Last 90 days", since: () => new Date(Date.now() - 90 * 86400_000) },
  { id: "year", label: "This year", since: () => new Date(new Date().getFullYear(), 0, 1) },
] as const;
const PRIO_COLORS: Record<LeadPriority, string> = {
  low: "var(--chart-2)",
  normal: "var(--chart-1)",
  high: "var(--chart-4)",
  urgent: "var(--chart-5)",
};
const rate = (w: number, l: number) => (w + l === 0 ? "—" : `${Math.round((w / (w + l)) * 100)}%`);

function Reports() {
  const me = useMe();
  const { data: teams = [] } = useTeams();
  const [team, setTeam] = useState(NONE);
  const [period, setPeriod] = useState<(typeof PERIODS)[number]["id"]>("all");
  const q = useQuery({
    queryKey: ["reports", team, period],
    queryFn: async () => {
      const since = PERIODS.find((p) => p.id === period)!.since();
      const { data, error } = await supabase.rpc("get_report_summary", {
        ...(team !== NONE ? { _team_id: team } : {}),
        ...(since ? { _since: since.toISOString() } : {}),
      });
      if (error) throw error;
      return data as unknown as Summary;
    },
  });
  const teamChoices = me.isAdmin ? teams : teams.filter((t) => me.managedTeamIds.includes(t.id));
  const scope = me.isAdmin
    ? "Organization-wide"
    : me.isManager
      ? "Teams you manage, plus leads you own or collaborate on"
      : "Your own and shared leads";
  const d = q.data;

  return (
    <div>
      <PageHeader
        title="Reports & analytics"
        description={`Scope: ${scope}. Calculated live from the database.`}
        actions={
          <>
            {teamChoices.length > 0 && (
              <Select value={team} onValueChange={setTeam}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>All in my scope</SelectItem>
                  {teamChoices.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select value={period} onValueChange={(v) => setPeriod(v as typeof period)}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PERIODS.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      />
      <PageBody className="space-y-6">
        {q.error ? (
          <ErrorState error={q.error} />
        ) : q.isLoading || !d ? (
          <Loading />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
              {(
                [
                  ["Total leads", d.total],
                  ["Assigned", d.assigned],
                  ["Unassigned", d.unassigned],
                  ["New", d.new],
                  ["Qualified", d.qualified],
                  ["Won", d.won],
                  ["Lost", d.lost],
                  ["Win rate", rate(d.won, d.lost)],
                  ["Pipeline value", formatMoney(d.pipeline_value)],
                  ["Won value", formatMoney(d.won_value)],
                  ["Active employees", d.active_employees],
                  ["Tasks completed", d.tasks_completed],
                  ["Tasks overdue", d.tasks_overdue],
                  ["Visits completed", d.visits_completed],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="min-w-0 rounded-xl border bg-card p-3 sm:p-4">
                  <p className="text-xs text-muted-foreground">{k}</p>
                  <p
                    className={`mt-1 break-words text-lg font-semibold tabular-nums sm:text-2xl ${k === "Tasks overdue" && Number(v) > 0 ? "text-destructive" : ""}`}
                  >
                    {v}
                  </p>
                </div>
              ))}
            </div>
            {d.total === 0 ? (
              <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">
                No leads in this scope and period yet — charts appear once leads exist.
              </p>
            ) : (
              <div className="grid gap-6 lg:grid-cols-2">
                <Chart title="Leads by status">
                  <BarChart
                    data={LEAD_STATUSES.map((s) => ({
                      name: s.label,
                      value: d.by_status.find((x) => x.status === s.value)?.count ?? 0,
                      color: s.color,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 10 }}
                      interval="preserveStartEnd"
                      angle={-35}
                      textAnchor="end"
                      height={80}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="value" name="Leads" radius={[4, 4, 0, 0]}>
                      {LEAD_STATUSES.map((s) => (
                        <Cell key={s.value} fill={s.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </Chart>
                <Chart title="Leads by priority">
                  <PieChart>
                    <Pie
                      data={d.by_priority.map((p) => ({
                        name: priorityLabel(p.priority),
                        value: p.count,
                        key: p.priority,
                      }))}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={55}
                      outerRadius={95}
                      paddingAngle={2}
                    >
                      {d.by_priority.map((p) => (
                        <Cell key={p.priority} fill={PRIO_COLORS[p.priority]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </Chart>
                <Chart title="Leads by team">
                  <BarChart
                    data={d.by_team.map((t) => ({
                      name: t.team,
                      Open: t.count - t.won - t.lost,
                      Won: t.won,
                      Lost: t.lost,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="Open" stackId="a" fill="var(--chart-1)" />
                    <Bar dataKey="Won" stackId="a" fill="var(--st-won)" />
                    <Bar dataKey="Lost" stackId="a" fill="var(--st-lost)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </Chart>
                <Chart title="Leads by employee (top 10)">
                  <BarChart
                    layout="vertical"
                    data={d.by_employee.slice(0, 10).map((e) => ({ name: e.name, Leads: e.count }))}
                    margin={{ left: 20 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      horizontal={false}
                      stroke="var(--border)"
                    />
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="Leads" fill="var(--chart-1)" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </Chart>
              </div>
            )}
            <div className="grid gap-6 lg:grid-cols-2">
              <div className="rounded-xl border bg-card">
                <p className="border-b p-4 font-semibold">Conversion performance</p>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Owner</TableHead>
                      <TableHead className="text-right">Leads</TableHead>
                      <TableHead className="text-right">Won</TableHead>
                      <TableHead className="text-right">Lost</TableHead>
                      <TableHead className="text-right">Win rate</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {d.by_employee.map((e) => (
                      <TableRow key={e.user_id ?? "none"}>
                        <TableCell className="text-sm">{e.name}</TableCell>
                        <TableCell className="text-right tabular-nums">{e.count}</TableCell>
                        <TableCell className="text-right tabular-nums">{e.won}</TableCell>
                        <TableCell className="text-right tabular-nums">{e.lost}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {rate(e.won, e.lost)}
                        </TableCell>
                      </TableRow>
                    ))}
                    {d.by_employee.length === 0 && (
                      <TableRow>
                        <TableCell
                          colSpan={5}
                          className="text-center text-sm text-muted-foreground"
                        >
                          No data.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              <div className="rounded-xl border bg-card">
                <p className="border-b p-4 font-semibold">Recent activities</p>
                <div className="divide-y">
                  {d.recent_activities.map((a) => (
                    <div key={a.id} className="p-3 text-sm">
                      <span className="font-medium">{ACTIVITY_LABEL[a.type]}</span> ·{" "}
                      <Link
                        to="/leads/$leadId"
                        params={{ leadId: a.lead_id }}
                        className="text-primary hover:underline"
                      >
                        {a.lead_name}
                      </Link>
                      <p className="text-muted-foreground">{a.description}</p>
                      <p className="text-xs text-muted-foreground">
                        {a.user_name ?? "—"} · {fmtDate(a.occurred_at, true)}
                      </p>
                    </div>
                  ))}
                  {d.recent_activities.length === 0 && (
                    <p className="p-6 text-center text-sm text-muted-foreground">No activity.</p>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </PageBody>
    </div>
  );
}

function Chart({ title, children }: { title: string; children: React.ReactElement }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-3 sm:p-4">
      <p className="mb-3 font-semibold">{title}</p>
      <div className="h-72 min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </div>
  );
}
