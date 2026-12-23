import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Lock, LockOpen } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { leadDetailQueryOptions, useInvalidateLead, type Lead } from "@/hooks/use-leads";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { bdtMinorUnits, formatSecuredBdt, securedMoney } from "@/lib/secured-money";
import { fmtDate } from "./common";

type LockLead = Pick<Lead, "locked_in_value" | "locked_in_at" | "secured_value_text">;

export function LockedInIndicator({
  lead,
  date = false,
  showValue = true,
}: {
  lead: LockLead;
  date?: boolean;
  showValue?: boolean;
}) {
  if (lead.locked_in_value == null) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
      <Lock className="size-3" aria-hidden="true" /> Locked In
      {showValue && ` · ${securedMoney(lead.secured_value_text)}`}
      {date && lead.locked_in_at ? ` · ${fmtDate(lead.locked_in_at)}` : ""}
    </span>
  );
}

type Action = "lock" | "revise" | "unlock" | "history";
const titles: Record<Action, string> = {
  lock: "Lock In project",
  revise: "Revise Locked-In Value",
  unlock: "Unlock project",
  history: "Project lock-in history",
};

export function LeadLockIn({
  lead,
  editable,
  manager,
}: {
  lead: Lead;
  editable: boolean;
  manager: boolean;
}) {
  const [action, setAction] = useState<Action | null>(null);
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [expected, setExpected] = useState(lead.updated_at);
  const [failure, setFailure] = useState("");
  const people = usePeopleMap();
  const invalidate = useInvalidateLead();
  const history = useQuery({ ...leadDetailQueryOptions(lead.id), enabled: action === "history" });
  const locked = lead.locked_in_value != null;
  const amount = bdtMinorUnits(lead.secured_value_text ?? "");
  const estimate = lead.estimated_value_text ?? lead.estimated_value?.toString();
  const estimateAmount = bdtMinorUnits(estimate ?? "");
  const next = bdtMinorUnits(value.trim());
  const revisionValid =
    /^\d{1,14}(\.\d{1,2})?$/.test(value.trim()) && next !== null && next > 0n && next !== amount;
  const disabledReason = !editable
    ? "You don’t have permission to lock in this project."
    : lead.status === "lost"
      ? "Reopen this lost lead before locking it in."
      : !estimateAmount || estimateAmount <= 0n
        ? "Enter a positive project value to lock it in."
        : "";

  function open(nextAction: Action) {
    setExpected(lead.updated_at);
    setReason("");
    setValue(lead.secured_value_text ?? "");
    setFailure("");
    setAction(nextAction);
  }

  async function submit() {
    if (!action || action === "history" || busy) return;
    setBusy(true);
    setFailure("");
    try {
      const { error } = await supabase.rpc("change_lead_lock_in", {
        _lead: lead.id,
        _action: action,
        _expected: expected,
        ...(action === "revise" ? { _value: value.trim() } : {}),
        ...(action === "lock" ? {} : { _reason: reason.trim() }),
      });
      if (error) {
        setFailure(error.message);
        if (error.code === "40001") invalidate(lead.id);
        return;
      }
      await invalidate(lead.id);
      toast.success(
        action === "lock"
          ? "Project locked in successfully. Secured business value updated."
          : action === "revise"
            ? "Locked-in value revised."
            : "Project unlocked.",
      );
      setAction(null);
    } catch {
      setFailure("Could not confirm the change. Refresh the lead before trying again.");
      invalidate(lead.id);
    } finally {
      setBusy(false);
    }
  }

  const entries = history.data?.activities.filter((item) => item.type === "project_lock_in");
  return (
    <section
      aria-label="Project lock-in"
      className="mt-2 space-y-1.5 rounded-md border p-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>
          Project value <strong>{securedMoney(estimate)}</strong>
        </span>
        {locked ? (
          <LockedInIndicator lead={lead} />
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!!disabledReason}
            onClick={() => open("lock")}
          >
            <Lock /> Lock In
          </Button>
        )}
      </div>
      {locked && lead.locked_in_at && (
        <p className="text-muted-foreground">
          {fmtDate(lead.locked_in_at)} · {personName(people.get(lead.locked_in_by ?? ""))} ·{" "}
          {lead.lock_in_method === "automatic" ? "Automatic" : "Manual"}
        </p>
      )}
      {locked && lead.progress < 100 && (
        <p className="text-amber-700 dark:text-amber-400">
          Progress is below 100%. The secured value remains active until the project is unlocked or
          closed as Lost.
        </p>
      )}
      {!locked && disabledReason && <p className="text-muted-foreground">{disabledReason}</p>}
      {manager && (locked || lead.unlocked_at != null) && (
        <div className="flex flex-wrap gap-1">
          <Button type="button" size="sm" variant="ghost" onClick={() => open("history")}>
            History
          </Button>
          {locked && (
            <>
              <Button type="button" size="sm" variant="ghost" onClick={() => open("revise")}>
                Revise Locked-In Value
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => open("unlock")}>
                <LockOpen /> Unlock
              </Button>
            </>
          )}
        </div>
      )}
      <Dialog
        open={action !== null}
        onOpenChange={(show) => {
          if (!show && !busy) setAction(null);
        }}
      >
        <DialogContent
          container={typeof document === "undefined" ? null : document.fullscreenElement}
        >
          <DialogHeader>
            <DialogTitle>{action && titles[action]}</DialogTitle>
            <DialogDescription className="break-words">
              {lead.company_name ? `${lead.company_name} · ` : ""}
              {lead.name}
            </DialogDescription>
          </DialogHeader>
          {action === "history" ? (
            <div className="space-y-2 text-sm">
              {history.isPending ? (
                <p>Loading history…</p>
              ) : history.isError || history.data?.failedSections.includes("activity") ? (
                <p>History is unavailable.</p>
              ) : !entries?.length ? (
                <p>No recorded changes.</p>
              ) : (
                entries.map((entry) => (
                  <div className="border-b pb-2" key={entry.id}>
                    <p>{entry.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDate(entry.occurred_at, true)} ·{" "}
                      {personName(people.get(entry.user_id ?? ""))}
                    </p>
                  </div>
                ))
              )}
            </div>
          ) : (
            <form
              className="space-y-3 text-sm"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              {action === "lock" && (
                <p>
                  Lock in this project for <strong>{securedMoney(estimate)}</strong>? This amount
                  will be included in the total locked-in project value. Current progress is{" "}
                  {lead.progress}%.
                </p>
              )}
              {action === "unlock" && (
                <p>
                  Unlocking will remove <strong>{securedMoney(lead.secured_value_text)}</strong>{" "}
                  from the secured business total.
                </p>
              )}
              {action === "revise" && (
                <>
                  <p>
                    Current locked-in value <strong>{securedMoney(lead.secured_value_text)}</strong>
                  </p>
                  <label className="block space-y-1">
                    <span>New locked-in value (BDT)</span>
                    <Input
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={17}
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      required
                    />
                  </label>
                  <p>
                    Difference{" "}
                    <strong>
                      {next !== null && amount !== null ? formatSecuredBdt(next - amount) : "—"}
                    </strong>
                  </p>
                </>
              )}
              {action !== "lock" && (
                <label className="block space-y-1">
                  <span>Reason</span>
                  <Textarea
                    value={reason}
                    maxLength={500}
                    onChange={(e) => setReason(e.target.value)}
                    required
                  />
                </label>
              )}
              {failure && (
                <p role="alert" className="text-destructive">
                  {failure}
                </p>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => setAction(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    busy ||
                    (action === "lock" ? !!disabledReason : !reason.trim()) ||
                    (action === "revise" && !revisionValid)
                  }
                >
                  {busy
                    ? "Saving…"
                    : action === "lock"
                      ? "Lock In"
                      : action === "unlock"
                        ? "Unlock project"
                        : "Confirm revision"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
