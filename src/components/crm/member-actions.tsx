import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, MoreHorizontal } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMe } from "@/hooks/use-me";
import { usePeople, useTeams, personName, type Person } from "@/hooks/use-directory";
import { ROLES, type AppRole, type AccountStatus } from "@/lib/crm";
import { PersonSelect } from "./common";

type Kind = "role" | "team" | "status" | "reassign" | "edit";

export function useMemberInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["people", "memberships", "member-stats", "teams", "me", "leads"])
      void qc.invalidateQueries({ queryKey: [k] });
  };
}

export function MemberActionsMenu({ person }: { person: Person }) {
  const me = useMe();
  const [open, setOpen] = useState<Kind | null>(null);
  const [status, setStatus] = useState<AccountStatus>("active");
  const self = person.id === me.id;
  const ownerProtected = person.role === "developer" && !me.isOwner;
  const managesThem =
    !!person.primary_team_id && me.managedTeamIds.includes(person.primary_team_id);
  const canAdmin = me.isAdmin && !self && !ownerProtected;
  const canMove =
    (me.isAdmin || (managesThem && person.role === "employee" && !self)) && !ownerProtected;
  const canEdit = me.isAdmin || managesThem || self;
  const canReassign = (me.isAdmin || managesThem) && !self;
  if (!canAdmin && !canMove && !canEdit && !canReassign) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon" variant="ghost" aria-label={`Actions for ${personName(person)}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canEdit && (
            <DropdownMenuItem onClick={() => setOpen("edit")}>Edit details</DropdownMenuItem>
          )}
          {canAdmin && (
            <DropdownMenuItem
              onClick={async () => {
                const { error } = await supabase.rpc("reset_member_onboarding", {
                  _user_id: person.id,
                });
                if (error) toast.error(error.message);
                else toast.success("Profile setup reset");
              }}
            >
              Reset profile setup
            </DropdownMenuItem>
          )}
          {canAdmin && (
            <DropdownMenuItem onClick={() => setOpen("role")}>Change role</DropdownMenuItem>
          )}
          {canMove && (
            <DropdownMenuItem onClick={() => setOpen("team")}>Change team</DropdownMenuItem>
          )}
          {canReassign && (
            <DropdownMenuItem onClick={() => setOpen("reassign")}>
              Reassign all leads
            </DropdownMenuItem>
          )}
          {canAdmin && (
            <>
              <DropdownMenuSeparator />
              {person.status !== "active" && (
                <DropdownMenuItem
                  onClick={() => {
                    setStatus("active");
                    setOpen("status");
                  }}
                >
                  Reactivate
                </DropdownMenuItem>
              )}
              {person.status === "active" && (
                <DropdownMenuItem
                  onClick={() => {
                    setStatus("suspended");
                    setOpen("status");
                  }}
                >
                  Suspend
                </DropdownMenuItem>
              )}
              {person.status !== "deactivated" && (
                <DropdownMenuItem
                  className="text-destructive"
                  onClick={() => {
                    setStatus("deactivated");
                    setOpen("status");
                  }}
                >
                  Deactivate
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <MemberDialog person={person} kind={open} status={status} onClose={() => setOpen(null)} />
    </>
  );
}

export function MemberDialog({
  person,
  kind,
  status,
  onClose,
}: {
  person: Person;
  kind: Kind | null;
  status?: AccountStatus;
  onClose: () => void;
}) {
  const me = useMe();
  const invalidate = useMemberInvalidate();
  const { data: teams = [] } = useTeams();
  const { data: people = [] } = usePeople();
  const [role, setRole] = useState<AppRole>(person.role ?? "employee");
  const [team, setTeam] = useState<string>(person.primary_team_id ?? "");
  const [target, setTarget] = useState<string | null>(null);
  const [name, setName] = useState(person.full_name);
  const [phone, setPhone] = useState(person.phone ?? "");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (kind) {
      setRole(person.role ?? "employee");
      setTeam(person.primary_team_id ?? "");
      setTarget(null);
      setName(person.full_name);
      setPhone(person.phone ?? "");
    }
  }, [kind, person]);

  async function submit() {
    setBusy(true);
    let error: { message: string } | null = null;
    let msg = "Saved";
    if (kind === "role")
      ({ error } = await supabase.rpc("set_member_role", { _user_id: person.id, _role: role }));
    if (kind === "team") {
      if (!team) {
        setBusy(false);
        return void toast.error("Choose a team");
      }
      ({ error } = await supabase.rpc("set_member_primary_team", {
        _user_id: person.id,
        _team_id: team,
      }));
    }
    if (kind === "status" && status)
      ({ error } = await supabase.rpc("set_member_status", {
        _user_id: person.id,
        _status: status,
      }));
    if (kind === "edit")
      ({ error } = await supabase
        .from("profiles")
        .update({ full_name: name.trim(), phone: phone.trim() || null })
        .eq("id", person.id));
    if (kind === "reassign") {
      if (!target) {
        setBusy(false);
        return void toast.error("Choose who receives the leads");
      }
      const r = await supabase.rpc("reassign_member_leads", {
        _from_user: person.id,
        _to_user: target,
      });
      error = r.error;
      msg = `${r.data ?? 0} leads reassigned`;
    }
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success(msg);
    invalidate();
    onClose();
  }

  const teamChoices = teams.filter(
    (t) => t.is_active && (me.isAdmin || me.managedTeamIds.includes(t.id)),
  );
  const receivers = people.filter(
    (p) =>
      p.status === "active" &&
      p.id !== person.id &&
      p.primary_team_id &&
      (me.isAdmin || me.managedTeamIds.includes(p.primary_team_id)),
  );
  const titles: Record<Kind, string> = {
    role: "Change role",
    team: "Change primary team",
    status:
      status === "active"
        ? "Reactivate account"
        : `${status === "suspended" ? "Suspend" : "Deactivate"} account`,
    reassign: "Reassign all leads",
    edit: "Edit details",
  };

  return (
    <Dialog open={!!kind} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {kind ? titles[kind] : ""} · {personName(person)}
          </DialogTitle>
          <DialogDescription>
            {kind === "team" &&
              "Every employee has exactly one primary team. Their leads keep their current team."}
            {kind === "status" &&
              status !== "active" &&
              "They lose access immediately and location sharing stops. Their history is preserved. Reassign their leads separately."}
            {kind === "status" &&
              status === "active" &&
              "They regain access with their current role and team."}
            {kind === "reassign" &&
              "Every lead they own moves to the chosen person, recorded as an offboarding transfer."}
            {kind === "role" && "Role changes are recorded in the audit log."}
            {kind === "edit" && "Update the name and phone shown across the CRM."}
          </DialogDescription>
        </DialogHeader>
        {kind === "role" && (
          <Select value={role} onValueChange={(v) => setRole(v as AppRole)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROLES.filter((r) => r.value !== "developer" || me.isOwner).map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {kind === "team" && (
          <Select value={team} onValueChange={setTeam}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Select a team" />
            </SelectTrigger>
            <SelectContent>
              {teamChoices.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {kind === "reassign" && (
          <PersonSelect
            people={receivers}
            value={target}
            onChange={setTarget}
            placeholder="Choose the new owner"
          />
        )}
        {kind === "edit" && (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="member-name">Full name</Label>
              <Input id="member-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="member-phone">Phone</Label>
              <Input id="member-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={kind === "status" && status !== "active" ? "destructive" : "default"}
            onClick={submit}
            disabled={busy}
          >
            {busy && <Loader2 className="animate-spin" />} Confirm
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
