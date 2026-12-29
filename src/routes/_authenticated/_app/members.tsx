import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Search } from "lucide-react";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Loading, RoleBadge, TimeAgo } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { MemberActionsMenu } from "@/components/crm/member-actions";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { usePeople, useTeamsMap, personName } from "@/hooks/use-directory";
import { ACCOUNT_STATUS_LABEL } from "@/lib/crm";
import { PersonAvatar } from "@/components/crm/person-avatar";

export const Route = createFileRoute("/_authenticated/_app/members")({
  head: () => ({
    meta: [
      { title: "Member management · SIMEX CRM" },
      { name: "description", content: "Manage member roles, teams and account status." },
      { property: "og:title", content: "Member management · SIMEX CRM" },
      { property: "og:description", content: "Manage member roles, teams and account status." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Members,
});

function Members() {
  const me = useMe();
  const { data: people = [], isLoading } = usePeople();
  const teams = useTeamsMap();
  const [q, setQ] = useState("");
  if (!me.isAdmin) return <NoAccess />;
  const rows = people
    .filter(
      (p) =>
        !(p as typeof p & { retired_at?: string }).retired_at ||
        (me.isOwner && !(p as typeof p & { cleanup_completed_at?: string }).cleanup_completed_at),
    )
    .filter((p) => ["active", "suspended", "deactivated"].includes(p.status))
    .filter((p) => !q || `${p.full_name} ${p.email}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader
        title="Member management"
        description="Role, team and status changes run through permission-checked actions and are audited."
      />
      <PageBody className="space-y-4">
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-3.5 size-4 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search members"
            aria-label="Search members"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="space-y-3 lg:hidden">
          {isLoading && <Loading />}
          {!isLoading && rows.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">No members match.</p>
          )}
          {rows.map((p) => (
            <article key={p.id} className="rounded-lg border bg-card p-4">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <div className="flex min-w-0 items-center gap-3">
                  <PersonAvatar person={p} className="size-10 shrink-0" />
                  <div className="min-w-0">
                    <Link
                      to="/employees/$userId"
                      params={{ userId: p.id }}
                      className="break-words text-sm font-medium hover:underline"
                    >
                      {personName(p)}
                    </Link>
                    <p
                      className="truncate text-xs text-muted-foreground"
                      title={p.email ?? undefined}
                    >
                      {p.email}
                    </p>
                    {p.job_title && <p className="text-xs text-muted-foreground">{p.job_title}</p>}
                  </div>
                </div>
                {p.id === me.id ? (
                  <span className="text-xs text-muted-foreground">You</span>
                ) : (
                  <MemberActionsMenu person={p} />
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <RoleBadge role={p.role} />
                <Badge variant={p.status === "active" ? "secondary" : "destructive"}>
                  {ACCOUNT_STATUS_LABEL[p.status]}
                </Badge>
              </div>
              <p className="mt-3 text-sm">
                {teams.get(p.primary_team_id ?? "")?.name ?? "No team"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Last active · <TimeAgo date={p.last_active_at} />
              </p>
            </article>
          ))}
        </div>
        <div className="hidden overflow-hidden rounded-lg border bg-card lg:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last active</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow>
                  <TableCell colSpan={6}>
                    <Loading />
                  </TableCell>
                </TableRow>
              )}
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-3">
                      <PersonAvatar person={p} className="size-9 shrink-0" />
                      <div className="min-w-0">
                        <Link
                          to="/employees/$userId"
                          params={{ userId: p.id }}
                          className="font-medium hover:underline"
                        >
                          {personName(p)}
                        </Link>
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
                    {teams.get(p.primary_team_id ?? "")?.name ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={p.status === "active" ? "secondary" : "destructive"}>
                      {ACCOUNT_STATUS_LABEL[p.status]}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    <TimeAgo date={p.last_active_at} />
                  </TableCell>
                  <TableCell className="text-right">
                    {p.id === me.id ? (
                      <span className="text-xs text-muted-foreground">You</span>
                    ) : (
                      <MemberActionsMenu person={p} />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PageBody>
    </div>
  );
}
