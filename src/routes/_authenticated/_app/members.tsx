import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Search } from "lucide-react";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Loading, RoleBadge, TimeAgo } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { MemberActionsMenu } from "@/components/crm/member-actions";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { usePeople, useTeamsMap, personName } from "@/hooks/use-directory";
import { ACCOUNT_STATUS_LABEL } from "@/lib/crm";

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
    .filter((p) => ["active", "suspended", "deactivated"].includes(p.status))
    .filter((p) => !q || `${p.full_name} ${p.email}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div>
      <PageHeader title="Member management" description="Role, team and status changes run through permission-checked actions and are audited." />
      <PageBody className="space-y-4">
        <div className="relative max-w-sm"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" /><Input className="pl-8" placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Member</TableHead><TableHead>Role</TableHead><TableHead>Team</TableHead><TableHead>Status</TableHead><TableHead>Last active</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {isLoading && <TableRow><TableCell colSpan={6}><Loading /></TableCell></TableRow>}
              {rows.map((p) => (
                <TableRow key={p.id}>
                  <TableCell><Link to="/employees/$userId" params={{ userId: p.id }} className="font-medium hover:underline">{personName(p)}</Link><p className="text-xs text-muted-foreground">{p.email}</p></TableCell>
                  <TableCell><RoleBadge role={p.role} /></TableCell>
                  <TableCell className="text-sm">{teams.get(p.primary_team_id ?? "")?.name ?? "—"}</TableCell>
                  <TableCell><Badge variant={p.status === "active" ? "secondary" : "destructive"}>{ACCOUNT_STATUS_LABEL[p.status]}</Badge></TableCell>
                  <TableCell className="text-sm text-muted-foreground"><TimeAgo date={p.last_active_at} /></TableCell>
                  <TableCell className="text-right">{p.id === me.id ? <span className="text-xs text-muted-foreground">You</span> : <MemberActionsMenu person={p} />}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PageBody>
    </div>
  );
}
