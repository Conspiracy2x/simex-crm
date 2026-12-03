import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Check, Loader2, UserCheck, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Empty, Loading, Section, fmtDate } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMe } from "@/hooks/use-me";
import { usePeople, useTeams, personName, type Person } from "@/hooks/use-directory";
import { ROLES, type AppRole } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/_app/approvals")({
  head: () => ({
    meta: [
      { title: "Registration approvals · SIMEX CRM" },
      { name: "description", content: "Review new registrations and assign their role and team." },
      { property: "og:title", content: "Registration approvals · SIMEX CRM" },
      {
        property: "og:description",
        content: "Review new registrations and assign their role and team.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Approvals,
});

function Approvals() {
  const me = useMe();
  const { data: people = [], isLoading } = usePeople();
  const [approve, setApprove] = useState<Person | null>(null);
  const [reject, setReject] = useState<Person | null>(null);
  if (!me.isAdmin) return <NoAccess />;
  const pending = people.filter((p) => p.status === "pending_approval");
  const unverified = people.filter((p) => p.status === "pending_verification");
  const rejected = people.filter((p) => p.status === "rejected");

  return (
    <div>
      <PageHeader
        title="Registration approvals"
        description="Only verified registrations can be approved. Nobody can approve their own account."
      />
      <PageBody className="max-w-4xl space-y-8">
        {isLoading && <Loading />}
        <Section title={`Awaiting approval (${pending.length})`}>
          {pending.length === 0 ? (
            <Empty icon={UserCheck} title="No registrations waiting" />
          ) : (
            <div className="divide-y rounded-xl border bg-card">
              {pending.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-medium">{personName(p)}</p>
                    <p className="text-sm text-muted-foreground">
                      {p.email} · registered {fmtDate(p.created_at)} · verified{" "}
                      {fmtDate(p.email_verified_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" variant="outline" onClick={() => setReject(p)}>
                      <X /> Reject
                    </Button>
                    <Button size="sm" onClick={() => setApprove(p)}>
                      <Check /> Approve
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
        <Section title={`Waiting for email verification (${unverified.length})`}>
          {unverified.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <div className="divide-y rounded-xl border bg-card">
              {unverified.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <p className="font-medium">{personName(p)}</p>
                    <p className="text-sm text-muted-foreground">
                      {p.email} · {fmtDate(p.created_at)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline">Not verified</Badge>
                    <Button size="sm" variant="ghost" onClick={() => setReject(p)}>
                      Reject
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
        {rejected.length > 0 && (
          <Section title="Rejected">
            <div className="divide-y rounded-xl border bg-card">
              {rejected.map((p) => (
                <div key={p.id} className="p-4 text-sm">
                  <span className="font-medium">{personName(p)}</span>{" "}
                  <span className="text-muted-foreground">
                    · {p.email}
                    {p.rejection_reason ? ` · ${p.rejection_reason}` : ""}
                  </span>
                </div>
              ))}
            </div>
          </Section>
        )}
      </PageBody>
      <ApproveDialog person={approve} onClose={() => setApprove(null)} />
      <RejectDialog person={reject} onClose={() => setReject(null)} />
    </div>
  );
}

function ApproveDialog({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const me = useMe();
  const qc = useQueryClient();
  const { data: teams = [] } = useTeams();
  const [role, setRole] = useState<AppRole>("employee");
  const [team, setTeam] = useState<string>("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!person) return;
    if (!team) return void toast.error("Choose a primary team");
    setBusy(true);
    const { error } = await supabase.rpc("approve_member", {
      _user_id: person.id,
      _role: role,
      _team_id: team,
    });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success(`${personName(person)} approved`);
    void qc.invalidateQueries({ queryKey: ["people"] });
    void qc.invalidateQueries({ queryKey: ["memberships"] });
    onClose();
  }
  return (
    <Dialog open={!!person} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Approve {personName(person)}</DialogTitle>
          <DialogDescription>Assign a role and the person's single primary team.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Role</Label>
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
          </div>
          <div className="space-y-1.5">
            <Label>Primary team</Label>
            <Select value={team} onValueChange={setTeam}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select a team" />
              </SelectTrigger>
              <SelectContent>
                {teams
                  .filter((t) => t.is_active)
                  .map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            {role === "manager" && (
              <p className="text-xs text-muted-foreground">
                They'll manage this team. You can add more teams on the Teams page.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Approve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RejectDialog({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!person) return;
    setBusy(true);
    const { error } = await supabase.rpc("reject_member", { _user_id: person.id, _reason: reason });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Registration rejected");
    void qc.invalidateQueries({ queryKey: ["people"] });
    setReason("");
    onClose();
  }
  return (
    <Dialog open={!!person} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reject {personName(person)}?</DialogTitle>
          <DialogDescription>They won't be able to access SIMEX CRM.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label>Reason (shown to the person)</Label>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
