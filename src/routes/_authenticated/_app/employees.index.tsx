import { useMapReporting } from "@/hooks/use-map-reporting";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Search } from "lucide-react";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Loading, NONE, RoleBadge, TimeAgo } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { PersonAvatar } from "@/components/crm/person-avatar";
import { Button } from "@/components/ui/button";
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
import { usePeople, useTeams, useTeamsMap, personName } from "@/hooks/use-directory";
import { useMemberStats } from "@/hooks/use-member-stats";
import { ACCOUNT_STATUS_LABEL, ROLES, initials } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/employees/")({
  head: () => ({
    meta: [
      { title: "Employees · SIMEX CRM" },
      { name: "description", content: "Team members, their workload and recent activity." },
      { property: "og:title", content: "Employees · SIMEX CRM" },
      { property: "og:description", content: "Team members, their workload and recent activity." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Employees,
});

function Employees() {
  const me = useMe();
  const navigate = useNavigate();
  const { data: people = [], isLoading } = usePeople();
  const { data: teams = [] } = useTeams();
  const teamsMap = useTeamsMap();
  const stats = useMemberStats();
  const roster = useMapReporting();
  const [manager, setManager] = useState(NONE);
  const [q, setQ] = useState("");
  const [team, setTeam] = useState(NONE);
  const [role, setRole] = useState(NONE);
  const [status, setStatus] = useState("active");
  if (!me.isAdmin && !me.isManager) return <NoAccess />;
  const rows = people
    .filter((p) => ["active", "suspended", "deactivated"].includes(p.status))
    .filter((p) => me.isAdmin || roster.data?.some((member) => member.id === p.id))
    .filter((p) => !q || `${p.full_name} ${p.email}`.toLowerCase().includes(q.toLowerCase()))
    .filter((p) => team === NONE || p.primary_team_id === team)
    .filter((p) => role === NONE || p.role === role)
    .filter((p) => status === NONE || p.status === status)
    .filter(
      (p) =>
        manager === NONE ||
        (p.role === "employee" &&
          (manager === "unassigned"
            ? !roster.data?.find((member) => member.id === p.id)?.manager_id
            : roster.data?.some((member) => member.id === p.id && member.manager_id === manager))),
    );

  return (
    <div>
      <PageHeader
        title="Employees"
        description={
          me.isAdmin ? "Everyone in the organization." : "Members of the teams you manage."
        }
      />
      <PageBody className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          <div className="relative col-span-2 min-w-0 sm:w-full sm:max-w-xs">
            <Search className="absolute left-3 top-3.5 size-4 text-muted-foreground" />
            <Input
              className="pl-9"
              aria-label="Search employees"
              placeholder="Search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <Select value={team} onValueChange={setTeam}>
            <SelectTrigger className="w-full sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>All teams</SelectItem>
              {teams.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={role} onValueChange={setRole}>
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>All roles</SelectItem>
              {ROLES.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-full sm:w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>Any status</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="suspended">Suspended</SelectItem>
              <SelectItem value="deactivated">Deactivated</SelectItem>
            </SelectContent>
          </Select>
          {me.isAdmin && (
            <select
              aria-label="Reporting manager"
              value={manager}
              onChange={(e) => setManager(e.target.value)}
              className="h-10 min-w-0 rounded-md border bg-background px-2 text-sm"
            >
              <option value={NONE}>All reporting managers</option>
              <option value="unassigned">Unassigned employees</option>
              {people
                .filter((p) => p.role === "manager" && p.status === "active")
                .map((p) => (
                  <option value={p.id} key={p.id}>
                    {personName(p)}
                  </option>
                ))}
            </select>
          )}
        </div>
        <div className="space-y-2 md:hidden">
          {isLoading && <Loading />}
          {!isLoading && rows.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">No employees match.</p>
          )}
          {rows.map((p) => {
            const s = stats.data?.get(p.id);
            return (
              <Button
                variant="ghost"
                key={p.id}
                onClick={() => navigate({ to: "/employees/$userId", params: { userId: p.id } })}
                className="block h-auto w-full whitespace-normal rounded-lg border bg-card p-4 text-left"
              >
                <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
                  <PersonAvatar person={p} className="size-10 shrink-0" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{personName(p)}</p>
                    <p className="truncate text-xs text-muted-foreground">{p.email}</p>
                    {p.job_title && (
                      <p className="truncate text-xs text-muted-foreground">{p.job_title}</p>
                    )}
                  </div>
                  <RoleBadge role={p.role} />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{teamsMap.get(p.primary_team_id ?? "")?.name ?? "No team"}</span>
                  <Badge variant={p.status === "active" ? "secondary" : "destructive"}>
                    {ACCOUNT_STATUS_LABEL[p.status]}
                  </Badge>
                  <span>{s?.open_leads ?? 0} open leads</span>
                  <span className={s?.overdue_tasks ? "text-destructive" : ""}>
                    {s?.overdue_tasks ?? 0} overdue
                  </span>
                  <TimeAgo date={p.last_active_at} />
                </div>
              </Button>
            );
          })}
        </div>
        <div className="hidden overflow-hidden rounded-xl border bg-card md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Open leads</TableHead>
                <TableHead className="text-right">Overdue tasks</TableHead>
                <TableHead>Last active</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={7}>
                    <Loading />
                  </TableCell>
                </TableRow>
              )}
              {!isLoading && rows.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="py-10 text-center text-sm text-muted-foreground"
                  >
                    No employees match.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((p) => {
                const s = stats.data?.get(p.id);
                return (
                  <TableRow
                    key={p.id}
                    className="cursor-pointer"
                    onClick={() => navigate({ to: "/employees/$userId", params: { userId: p.id } })}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <PersonAvatar person={p} className="size-9 shrink-0" />
                        <div className="min-w-0">
                          <p className="font-medium">{personName(p)}</p>
                          <p className="text-xs text-muted-foreground">{p.email}</p>
                          {p.job_title && (
                            <p className="text-xs text-muted-foreground">{p.job_title}</p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <RoleBadge role={p.role} />
                    </TableCell>
                    <TableCell className="text-sm">
                      {teamsMap.get(p.primary_team_id ?? "")?.name ?? "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant={p.status === "active" ? "secondary" : "destructive"}>
                        {ACCOUNT_STATUS_LABEL[p.status]}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{s?.open_leads ?? 0}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {s?.overdue_tasks ? (
                        <span className="text-destructive">{s.overdue_tasks}</span>
                      ) : (
                        0
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <TimeAgo date={p.last_active_at} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      </PageBody>
    </div>
  );
}
