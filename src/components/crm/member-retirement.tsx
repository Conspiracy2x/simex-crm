import { useState, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { personName, usePeople, useTeams, type Person } from "@/hooks/use-directory";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { crmRpc } from "@/lib/customer-workflows";
import { securedMoney } from "@/lib/secured-money";
import { retireMember } from "@/lib/member-retirement.functions";

type Scope = "account" | "exclusive";
type Preview = {
  counts: Record<string, number | string>;
  revision: string;
  scope: Scope;
  reports: string[];
  result?: string;
  blockedBuckets?: string[];
};
export function Reports({
  ids,
  target,
  value,
  change,
}: {
  ids: string[];
  target: string;
  value: string;
  change: (v: string) => void;
}) {
  const { data: people = [] } = usePeople();
  if (!ids.length) return null;
  return (
    <div className="grid gap-2 text-sm">
      <p>Direct reports · {ids.length}</p>
      <ul className="max-h-24 overflow-y-auto text-muted-foreground">
        {ids.map((id) => (
          <li key={id}>{personName(people.find((p) => p.id === id))}</li>
        ))}
      </ul>
      <label>
        Reporting after removal
        <select
          className="mt-1 block h-10 w-full rounded-md border bg-background px-2"
          value={value}
          onChange={(e) => change(e.target.value)}
        >
          <option value="">Choose a manager or unassign</option>
          <option value="none">Leave explicitly unassigned</option>
          {people
            .filter((p) => p.id !== target && p.role === "manager" && p.status === "active")
            .map((p) => (
              <option key={p.id} value={p.id}>
                {personName(p)}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
}
function ImpactSummary({ counts: c }: { counts: Preview["counts"] }) {
  const n = (key: string) => Number(c[key] ?? 0);
  const groups = [
    {
      title: "To be removed",
      rows: [
        ["Leads archived", n("Archive leads")],
        ["Sales", n("Delete sales")],
        ["Projects", n("Delete projects")],
        ["Tasks", n("Delete tasks")],
        ["Visits", n("Delete visits")],
        ["Meetings", n("Delete meetings")],
        ["Exclusive files", n("Delete exclusive files")],
        ["Personal notes", n("Remove personal notes")],
        ["Profile pictures", n("Remove profile pictures")],
        ["Location history", n("Remove location samples")],
        ["Team memberships", n("Remove memberships")],
      ],
    },
    {
      title: "Records retained",
      rows: [
        ["Leads", n("Retain leads")],
        ["Sales", n("Sales") - n("Delete sales")],
        ["Active projects", n("Retain active projects")],
        ["Tasks", n("Tasks") - n("Delete tasks")],
        ["Visits", n("Visits") - n("Delete visits")],
        ["Meetings", n("Meetings") - n("Delete meetings")],
        ["Customer files", n("Retain lead files")],
      ],
    },
    {
      title: "Responsibilities",
      rows: [
        ["Leads to unassign", n("Unassign leads")],
        ["Tasks to unassign", n("Unassign tasks")],
        ["Territories to unassign", n("Unassign territories")],
        ["Employees to reassign", n("Reassign reports")],
      ],
    },
  ].filter((g) => g.rows.some(([, v]) => Number(v) > 0));
  return (
    <div className="space-y-3">
      {n("Preserve protected files") > 0 && (
        <p className="rounded-md bg-muted p-2.5 text-sm">
          <strong>
            {n("Preserve protected files")} protected customer{" "}
            {n("Preserve protected files") === 1 ? "file" : "files"}
          </strong>{" "}
          will be preserved and transferred to company-managed Storage.
        </p>
      )}
      {groups.map((group) => (
        <section key={group.title} className="space-y-1">
          <h3 className="font-medium">{group.title}</h3>
          <dl className="grid grid-cols-1 gap-x-5 gap-y-1 sm:grid-cols-2 text-muted-foreground">
            {group.rows
              .filter(([, v]) => Number(v) > 0)
              .map(([label, value]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt>{label}</dt>
                  <dd className="font-medium tabular-nums text-foreground">{value}</dd>
                </div>
              ))}
          </dl>
        </section>
      ))}
      {(n("Delete sales BDT") > 0 || n("Affected pipeline BDT") > 0) && (
        <section className="rounded-md border p-2.5">
          <h3 className="font-medium">Financial impact</h3>
          {n("Delete sales BDT") > 0 && (
            <p>Confirmed sales decrease by {securedMoney(String(c["Delete sales BDT"]))}</p>
          )}
          {n("Affected pipeline BDT") > 0 && (
            <p>Affected pipeline value {securedMoney(String(c["Affected pipeline BDT"]))}</p>
          )}
        </section>
      )}
      {!groups.length && !n("Preserve protected files") && (
        <p className="text-muted-foreground">
          No linked business records require removal or reassignment.
        </p>
      )}
      <details className="rounded-md border p-2.5 text-xs">
        <summary className="cursor-pointer font-medium">Detailed impact</summary>
        <dl className="mt-2 grid gap-1">
          {Object.entries(c)
            .filter(([, v]) => Number(v) !== 0)
            .map(([key, value]) => (
              <div key={key} className="flex justify-between gap-2">
                <dt>{key}</dt>
                <dd className="font-medium">
                  {key.endsWith("BDT") ? securedMoney(String(value)) : value}
                </dd>
              </div>
            ))}
        </dl>
      </details>
    </div>
  );
}
export function MemberRetirement({ person, onClose }: { person: Person; onClose: () => void }) {
  const [scope, setScope] = useState<Scope>();
  const [typed, type] = useState("");
  const [review, setReview] = useState("");
  const [manager, setManager] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const qc = useQueryClient();
  const { data: teams } = useTeams();
  const { data: people } = usePeople();
  const reporting = useMapReporting();
  const boss = reporting.data?.find((p) => p.id === person.id)?.manager_id;
  const preview = useQuery({
    queryKey: ["member-impact", person.id, scope],
    enabled: !!scope,
    gcTime: 0,
    retry: false,
    queryFn: () => crmRpc<Preview>("crm_member_preview", { _target: person.id, _scope: scope }),
  });
  const plan = preview.data;
  const valid =
    plan &&
    plan.scope === scope &&
    !plan.counts["Blocking storage references"] &&
    review === plan.revision &&
    typed === "DELETE" &&
    (!plan.reports.length || manager) &&
    !preview.isFetching &&
    !preview.error;
  async function execute() {
    if (!valid || !plan || !scope || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      await retireMember({
        data: {
          target: person.id,
          scope,
          confirm: "DELETE",
          reviewed: true,
          revision: plan.revision,
          manager: manager && manager !== "none" ? manager : null,
        },
      });
      toast.success("Member permanently deleted");
      onClose();
    } catch (e) {
      type("");
      setReview("");
      toast.error(e instanceof Error ? e.message : "Review the current operation and retry.");
      await preview.refetch();
    } finally {
      setBusy(false);
      lock.current = false;
      void qc.invalidateQueries();
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-3 overflow-hidden wrap-anywhere sm:max-w-lg">
        <DialogTitle className="pr-8">Permanently delete member</DialogTitle>
        <DialogDescription>
          {personName(person)} · {person.email} · {person.role} ·{" "}
          {teams?.find((t) => t.id === person.primary_team_id)?.name ?? "No team"} · Manager{" "}
          {boss ? personName(people?.find((p) => p.id === boss)) : "unassigned"}
        </DialogDescription>
        <fieldset disabled={busy} className="shrink-0 grid min-w-0 gap-2 text-sm">
          {(["account", "exclusive"] as const).map((key) => (
            <label key={key} className="flex items-center gap-2">
              <input
                name="scope"
                type="radio"
                checked={key === scope}
                onChange={() => {
                  setScope(key);
                  type("");
                  setReview("");
                  setManager("");
                }}
              />
              {key === "account" ? "Delete account only" : "Delete account and exclusive data"}
            </label>
          ))}
        </fieldset>
        <div className="min-h-0 overflow-y-auto space-y-3 text-sm pr-1">
          <p className="text-muted-foreground">
            Both options remove personal data and unassign open leads, territories and tasks. Shared
            records, customer documents and historical attribution stay protected. Only the listed
            deletions and lead archives apply.
          </p>
          {preview.isFetching && <p role="status">Checking impact…</p>}
          {preview.error && <p role="alert">Impact unavailable. Close and retry.</p>}
          {plan && plan.scope !== scope && (
            <p>Cleanup started. Select the original {plan.scope} option to resume.</p>
          )}
          {plan && plan.scope === scope && (
            <>
              {plan.result && (
                <p role="alert">
                  Database cleanup already committed · {plan.result}. Retry remaining steps only.
                </p>
              )}
              <ImpactSummary counts={plan.counts} />
              {!!plan.counts["Blocking storage references"] && (
                <p
                  role="alert"
                  className="rounded-md border border-destructive/30 p-2 text-destructive"
                >
                  Some Storage dependencies cannot be migrated automatically
                  {plan.blockedBuckets?.length ? " (" + plan.blockedBuckets.join(", ") + ")" : ""}.
                  Retain these files and ask a Developer to review their linked records and
                  supported transfer options before retrying. No records will be removed.
                </p>
              )}
              <Reports
                ids={plan.reports}
                target={person.id}
                value={manager}
                change={(v) => {
                  setManager(v);
                  setReview("");
                }}
              />
            </>
          )}
        </div>
        <div className="shrink-0 border-t pt-3 space-y-2">
          <p className="text-xs font-medium text-destructive">
            Permanent account deletion cannot be undone.
          </p>
          {plan && plan.scope === scope && (
            <>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1"
                  disabled={busy}
                  checked={review === plan.revision}
                  onChange={(e) => setReview(e.target.checked ? plan.revision : "")}
                />
                I reviewed the changes and understand the consequences.
              </label>
              <label className="block text-sm">
                Type DELETE to confirm
                <Input
                  className="mt-1"
                  disabled={busy}
                  autoComplete="off"
                  value={typed}
                  onChange={(e) => type(e.target.value)}
                />
              </label>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!valid || busy} onClick={execute}>
            {busy ? "Removing…" : "Permanently Delete Member"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
