import { useQuery } from "@tanstack/react-query";
import { crmRpc } from "@/lib/customer-workflows";
import { getPosition as getPos } from "@/lib/geolocation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  COLLAB_ROLES,
  LEAD_STATUSES,
  LOST_REASONS,
  MANUAL_ACTIVITY_TYPES,
  ACTIVITY_LABEL,
  TRANSFER_REASONS,
  errMsg,
  type ActivityType,
  type CollaboratorRole,
  type LeadStatus,
  type LostReason,
  type TransferReason,
} from "@/lib/crm";
import { useMe } from "@/hooks/use-me";
import { usePeople, useTeamsMap, personName } from "@/hooks/use-directory";
import { useInvalidateLead, type Lead } from "@/hooks/use-leads";
import { PersonSelect, fromLocalInput, toLocalInput } from "./common";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs font-medium">{label}</Label>
      {children}
    </div>
  );
}

export function StatusDialog({
  lead,
  open,
  onOpenChange,
  canReopen,
}: {
  lead: Lead;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  canReopen: boolean;
}) {
  const invalidate = useInvalidateLead();
  const [status, setStatus] = useState<LeadStatus>(lead.status);
  const [reason, setReason] = useState<LostReason | "">("");
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const closed = lead.status === "won" || lead.status === "lost";
  const canMarkLost = lead.locked_in_value == null || canReopen;

  useEffect(() => {
    if (open) {
      setStatus(lead.status);
      setReason("");
      setNotes("");
      setDate(toLocalInput(lead.next_follow_up_at));
    }
  }, [open, lead.status, lead.next_follow_up_at]);

  async function submit() {
    if (status === lead.status) return void toast.error("Choose a different status");
    if (status === "lost" && !reason) return void toast.error("Choose a lost reason");
    if (status === "on_hold" && !date)
      return void toast.error("A follow-up date is required for On Hold");
    setBusy(true);
    const { error } = await supabase.rpc("change_lead_status", {
      _lead_id: lead.id,
      _status: status,
      ...(status === "lost" && reason ? { _lost_reason: reason } : {}),
      ...(notes.trim() ? { _notes: notes.trim() } : {}),
      ...(date && (status === "on_hold" || status === "site_visit_scheduled")
        ? { _follow_up_at: fromLocalInput(date)! }
        : {}),
    });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Status updated");
    invalidate(lead.id);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change status</DialogTitle>
          <DialogDescription>
            {closed && !canReopen
              ? "Only a manager or administrator can reopen a Won or Lost lead."
              : "Every status change is recorded in the lead history."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Row label="New status">
            <Select
              value={status}
              onValueChange={(v) => setStatus(v as LeadStatus)}
              disabled={closed && !canReopen}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LEAD_STATUSES.map((s) => (
                  <SelectItem
                    key={s.value}
                    value={s.value}
                    disabled={s.value === "lost" && !canMarkLost}
                  >
                    <span
                      className="mr-1 inline-block size-2 rounded-full"
                      style={{ background: s.color }}
                    />{" "}
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {!canMarkLost && (
            <p className="text-sm text-muted-foreground">
              Only authorized management can mark a locked-in project Lost.
            </p>
          )}
          {status === "lost" && lead.locked_in_value != null && (
            <p className="text-sm text-amber-700 dark:text-amber-400">
              Marking this lead Lost removes its current locked-in value from the secured business
              total. Its history is retained.
            </p>
          )}
          {status === "lost" && (
            <Row label="Lost reason *">
              <Select value={reason} onValueChange={(v) => setReason(v as LostReason)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a reason" />
                </SelectTrigger>
                <SelectContent>
                  {LOST_REASONS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
          )}
          {(status === "on_hold" || status === "site_visit_scheduled") && (
            <Row label={status === "on_hold" ? "Follow-up date *" : "Site visit date"}>
              <Input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
              <p className="text-xs text-muted-foreground">
                {status === "on_hold"
                  ? "A single reminder task is kept for the owner."
                  : "A site visit task is created for the owner."}
              </p>
            </Row>
          )}
          <Row label="Notes">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
          </Row>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy || (closed && !canReopen)}>
            {busy && <Loader2 className="animate-spin" />} Update status
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** mode "direct": admins (any team) and managers (same team) assign/transfer immediately; "request": submit for approval */
export function OwnershipDialog({
  lead,
  open,
  onOpenChange,
  mode,
}: {
  lead: Lead;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  mode: "direct" | "request";
}) {
  const me = useMe();
  const { data: people = [] } = usePeople();
  const teams = useTeamsMap();
  const invalidate = useInvalidateLead();
  const [to, setTo] = useState<string | null>(null);
  const [reason, setReason] = useState<TransferReason | "">("");
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const isTransfer = !!lead.owner_id;

  useEffect(() => {
    if (open) {
      setTo(null);
      setReason("");
      setNotes("");
      setConfirm(false);
    }
  }, [open]);

  const eligible = useMemo(
    () =>
      people.filter(
        (p) =>
          p.status === "active" &&
          p.primary_team_id &&
          p.id !== lead.owner_id &&
          (mode === "request" || me.isAdmin || p.primary_team_id === lead.team_id),
      ),
    [people, lead.owner_id, lead.team_id, mode, me.isAdmin],
  );
  const target = people.find((p) => p.id === to);
  const cross = !!target && target.primary_team_id !== lead.team_id;

  async function submit() {
    if (!to) return void toast.error("Choose a new owner");
    if ((isTransfer || mode === "request") && !reason) return void toast.error("Choose a reason");
    if (!confirm) return setConfirm(true);
    setBusy(true);
    const args = {
      _lead_id: lead.id,
      ...(reason ? { _reason: reason } : {}),
      ...(notes.trim() ? { _notes: notes.trim() } : {}),
    };
    const { error } =
      mode === "direct"
        ? await supabase.rpc("transfer_lead", { ...args, _new_owner_id: to })
        : await supabase.rpc("request_lead_transfer", {
            _lead_id: lead.id,
            _to_owner_id: to,
            _reason: reason as TransferReason,
            ...(notes.trim() ? { _notes: notes.trim() } : {}),
          });
    setBusy(false);
    if (error) {
      setConfirm(false);
      return void toast.error(error.message);
    }
    toast.success(
      mode === "direct"
        ? isTransfer
          ? "Lead transferred"
          : "Lead assigned"
        : "Transfer request submitted for approval",
    );
    invalidate(lead.id);
    onOpenChange(false);
  }

  const title =
    mode === "request" ? "Request transfer" : isTransfer ? "Transfer lead" : "Assign lead";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {mode === "request"
              ? "A manager (same team) or an Developer/Admin (other team) will review the request."
              : "The previous owner and the full assignment history are preserved."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Row label="New owner *">
            <PersonSelect
              people={eligible}
              value={to}
              onChange={(v) => {
                setTo(v);
                setConfirm(false);
              }}
              placeholder="Select an employee"
            />
            {target && (
              <p className="text-xs text-muted-foreground">
                Team: {teams.get(target.primary_team_id ?? "")?.name ?? "—"}
                {cross &&
                  " · cross-team: the lead will move to this team and other-team collaborators lose access"}
              </p>
            )}
          </Row>
          {(isTransfer || mode === "request") && (
            <Row label="Reason *">
              <Select value={reason} onValueChange={(v) => setReason(v as TransferReason)}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select a reason" />
                </SelectTrigger>
                <SelectContent>
                  {TRANSFER_REASONS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
          )}
          <Row label="Notes">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </Row>
          {confirm && target && (
            <p className="rounded-lg border bg-accent p-3 text-sm text-accent-foreground">
              Confirm: {mode === "request" ? "request moving" : "move"} <strong>{lead.name}</strong>{" "}
              to <strong>{personName(target)}</strong>?
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} {confirm ? "Confirm" : title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CollaboratorDialog({
  lead,
  open,
  onOpenChange,
  existing,
}: {
  lead: Lead;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  existing: string[];
}) {
  const me = useMe();
  const candidates = useQuery({
    queryKey: ["lead", lead.id, "collaboration-candidates", me.id],
    enabled: open,
    queryFn: ({ signal }) =>
      crmRpc<{ id: string; full_name: string }[]>(
        "crm_collaboration_candidates",
        { _lead: lead.id },
        signal,
      ),
  });
  const invalidate = useInvalidateLead();
  const [user, setUser] = useState<string | null>(null);
  const [role, setRole] = useState<CollaboratorRole>("viewer");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setUser(null);
      setRole("viewer");
    }
  }, [open]);
  const eligible = candidates.data?.filter((person) => !existing.includes(person.id)) ?? [];

  async function submit() {
    if (!user) return void toast.error("Choose a team member");
    setBusy(true);
    const { error } = await supabase.rpc("add_lead_collaborator", {
      _lead_id: lead.id,
      _user_id: user,
      _role: role,
    });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Collaborator added");
    invalidate(lead.id);
    onOpenChange(false);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add collaborator</DialogTitle>
          <DialogDescription>
            Cross-team collaboration is disabled, so only members of this lead's team are listed.
            Primary ownership doesn't change.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Row label="Team member">
            <select
              aria-label="Team member"
              className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
              value={user ?? ""}
              onChange={(event) => setUser(event.target.value || null)}
            >
              <option value="">
                {candidates.isError ? "Couldn’t load team members" : "Choose a team member"}
              </option>
              {eligible.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.full_name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Access">
            <Select value={role} onValueChange={(v) => setRole(v as CollaboratorRole)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COLLAB_ROLES.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label} — {r.hint}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ActivityDialog({
  lead,
  open,
  onOpenChange,
  defaultType = "note",
}: {
  lead: Lead;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  defaultType?: ActivityType;
}) {
  const me = useMe();
  const invalidate = useInvalidateLead();
  const [type, setType] = useState<ActivityType>(defaultType);
  const [desc, setDesc] = useState("");
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setType(defaultType);
      setDesc("");
      setWhen(toLocalInput(new Date().toISOString()));
    }
  }, [open, defaultType]);

  async function getPosition(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
    if (!navigator.geolocation) return null;
    return new Promise((res) =>
      getPos(
        (p) =>
          res({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => res(null),
      ),
    );
  }

  async function submit() {
    if (!desc.trim()) return void toast.error("Add a short description");
    setBusy(true);
    const metadata =
      type === "check_in" || type === "visit" ? { position: await getPosition() } : {};
    const { error } = await supabase.from("lead_activities").insert({
      lead_id: lead.id,
      type,
      description: desc.trim(),
      occurred_at: fromLocalInput(when) ?? new Date().toISOString(),
      metadata,
      organization_id: me.profile.organization_id,
      user_id: me.id,
    });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Activity recorded");
    invalidate(lead.id);
    onOpenChange(false);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record activity</DialogTitle>
          <DialogDescription>
            Activities are added to the lead timeline and can't be overwritten later.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Row label="Type">
              <Select value={type} onValueChange={(v) => setType(v as ActivityType)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MANUAL_ACTIVITY_TYPES.map((t) => (
                    <SelectItem key={t} value={t}>
                      {ACTIVITY_LABEL[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Row>
            <Row label="When">
              <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </Row>
          </div>
          <Row label="Description">
            <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={4} />
          </Row>
          {(type === "check_in" || type === "visit") && (
            <p className="text-xs text-muted-foreground">
              Your current position is attached if you allow location access.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
