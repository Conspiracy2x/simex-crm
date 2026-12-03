import { createFileRoute } from "@tanstack/react-router";
import { Check, Minus } from "lucide-react";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { NoAccess } from "@/components/crm/no-access";
import { MemberActionsMenu } from "@/components/crm/member-actions";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useMe } from "@/hooks/use-me";
import { usePeople, personName } from "@/hooks/use-directory";
import { ROLES } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/roles")({
  head: () => ({
    meta: [
      { title: "Roles & permissions · SIMEX CRM" },
      { name: "description", content: "What each SIMEX CRM role can do, and who holds it." },
      { property: "og:title", content: "Roles & permissions · SIMEX CRM" },
      { property: "og:description", content: "What each SIMEX CRM role can do, and who holds it." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Roles,
});

// owner, admin, manager, employee
const MATRIX: [string, [boolean | string, boolean | string, boolean | string, boolean | string]][] =
  [
    ["View leads", ["All", "All", "Managed teams", "Assigned, shared & own unassigned"]],
    ["Create leads", ["Any team", "Any team", "Managed teams", "Own team"]],
    ["Assign / transfer within a team", [true, true, "Managed teams", false]],
    ["Approve cross-team transfers", [true, true, false, false]],
    ["Request transfers", [true, true, true, true]],
    ["Add / remove collaborators", [true, true, "Managed teams", "Leads they own"]],
    ["Reopen Won / Lost leads", [true, true, "Managed teams", false]],
    ["Draw & assign territories", [true, true, "Managed teams", false]],
    ["See employee locations", ["All", "All", "Managed teams", "Own only"]],
    ["Approve registrations", [true, true, false, false]],
    ["Change roles & account status", [true, "Not Developer role*", false, false]],
    ["Manage teams", [true, true, "Edit managed teams", false]],
    ["Reports", ["Organization", "Organization", "Managed teams", "Personal"]],
    ["Audit log & organization settings", [true, true, false, false]],
  ];

function Cell({ v }: { v: boolean | string }) {
  if (v === true) return <Check className="mx-auto size-4 text-success" />;
  if (v === false) return <Minus className="mx-auto size-4 text-muted-foreground" />;
  return <span className="text-xs">{v}</span>;
}

function Roles() {
  const me = useMe();
  const { data: people = [] } = usePeople();
  if (!me.isAdmin) return <NoAccess />;
  const active = people.filter((p) => p.status === "active");
  return (
    <div>
      <PageHeader
        title="Roles & permissions"
        description="Enforced in the database for every request, not only hidden in the interface."
      />
      <PageBody className="space-y-8">
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Capability</TableHead>
                {ROLES.map((r) => (
                  <TableHead key={r.value} className="text-center">
                    {r.label}{" "}
                    <span className="text-muted-foreground">
                      ({active.filter((p) => p.role === r.value).length})
                    </span>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {MATRIX.map(([cap, vals]) => (
                <TableRow key={cap}>
                  <TableCell className="text-sm font-medium">{cap}</TableCell>
                  {vals.map((v, i) => (
                    <TableCell key={i} className="text-center">
                      <Cell v={v} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="border-t p-3 text-xs text-muted-foreground">
            * Admins can grant the Developer role only if the Developer allows it in Organization
            settings. Nobody can change their own role.
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {ROLES.map((r) => (
            <div key={r.value} className="rounded-xl border bg-card p-4">
              <p className="font-semibold">{r.label}</p>
              <div className="mt-2 space-y-1">
                {active
                  .filter((p) => p.role === r.value)
                  .map((p) => (
                    <div key={p.id} className="flex items-center justify-between text-sm">
                      <span className="truncate">{personName(p)}</span>
                      {p.id !== me.id && <MemberActionsMenu person={p} />}
                    </div>
                  ))}
                {active.filter((p) => p.role === r.value).length === 0 && (
                  <p className="text-sm text-muted-foreground">Nobody</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </PageBody>
    </div>
  );
}
