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
      <DialogContent className="max-h-[90dvh] overflow-y-auto wrap-anywhere sm:max-w-lg">
        <DialogTitle>Permanently delete member</DialogTitle>
        <DialogDescription>
          {personName(person)} · {person.email} · {person.role} ·{" "}
          {teams?.find((t) => t.id === person.primary_team_id)?.name ?? "No team"} · Manager{" "}
          {boss ? personName(people?.find((p) => p.id === boss)) : "unassigned"}
        </DialogDescription>
        <fieldset disabled={busy} className="grid min-w-0 gap-3 text-sm">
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
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-muted p-3 text-xs">
                {Object.entries(plan.counts).map(([key, value]) => (
                  <div key={key} className="flex flex-wrap justify-between gap-1">
                    <dt>{key}</dt>
                    <dd className="font-medium">
                      {key.endsWith("BDT") ? securedMoney(String(value)) : value}
                    </dd>
                  </div>
                ))}
              </dl>
              {!!plan.counts["Blocking storage references"] && (
                <p role="alert">
                  Protected files still depend on this login. Removal is blocked so that those
                  records stay intact.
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
              <label className="text-destructive">
                <input
                  type="checkbox"
                  checked={review === plan.revision}
                  onChange={(e) => setReview(e.target.checked ? plan.revision : "")}
                />{" "}
                I reviewed these irreversible changes
                {scope === "exclusive"
                  ? " including possible changes to company sales and pipeline totals"
                  : ""}
                .
              </label>
              <label>
                Type DELETE to confirm
                <Input autoComplete="off" value={typed} onChange={(e) => type(e.target.value)} />
              </label>
            </>
          )}
        </fieldset>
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
