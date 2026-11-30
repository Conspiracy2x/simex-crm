import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Building2, Loader2, Plus, Trash2, UserMinus, UserPlus } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";
import { PersonAvatar } from "@/components/crm/person-avatar";
import { supabase } from "@/integrations/supabase/client";
import { PageBody, PageHeader } from "@/components/crm/app-shell";
import { Empty, Loading, PersonSelect, RoleBadge, Section, fmtDate } from "@/components/crm/common";
import { NoAccess } from "@/components/crm/no-access";
import { MemberDialog } from "@/components/crm/member-actions";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useMe, canManageTeam } from "@/hooks/use-me";
import {
  useMemberships,
  usePeople,
  useTeams,
  personName,
  type Person,
} from "@/hooks/use-directory";
import { ACTIVITY_LABEL, type Tables } from "@/lib/crm";
import { cn } from "@/lib/utils";

type Team = Tables<"teams">;
const COLORS = [
  "#2563eb",
  "#0891b2",
  "#16a34a",
  "#ca8a04",
  "#ea580c",
  "#dc2626",
  "#9333ea",
  "#475569",
];

export const Route = createFileRoute("/_authenticated/_app/teams")({
  head: () => ({
    meta: [
      { title: "Teams · SIMEX CRM" },
      { name: "description", content: "Teams, managers, members and team performance." },
      { property: "og:title", content: "Teams · SIMEX CRM" },
      { property: "og:description", content: "Teams, managers, members and team performance." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TeamsPage,
});

function useInvalidateTeams() {
  const qc = useQueryClient();
  return () => {
    for (const k of ["teams", "memberships", "people", "me", "team-stats"])
      void qc.invalidateQueries({ queryKey: [k] });
  };
}

function TeamsPage() {
  const me = useMe();
  const { data: teams = [], isLoading } = useTeams();
  const { data: memberships = [] } = useMemberships();
  const { data: people = [] } = usePeople();
  const [edit, setEdit] = useState<Team | "new" | null>(null);
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const stats = useQuery({
    queryKey: ["team-stats"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select("team_id, status")
        .is("deleted_at", null)
        .limit(10000);
      if (error) throw error;
      const m = new Map<string, { total: number; won: number; lost: number }>();
      for (const l of data ?? []) {
        const k = l.team_id ?? "";
        const s = m.get(k) ?? { total: 0, won: 0, lost: 0 };
        s.total++;
        if (l.status === "won") s.won++;
        if (l.status === "lost") s.lost++;
        m.set(k, s);
      }
      return m;
    },
  });
  if (!me.isAdmin && !me.isManager) return <NoAccess />;
  const activePeople = new Set(people.filter((p) => p.status === "active").map((p) => p.id));

  return (
    <div>
      <PageHeader
        title="Teams"
        description="Every employee belongs to exactly one primary team."
        actions={
          me.isAdmin && (
            <Button onClick={() => setEdit("new")}>
              <Plus /> New team
            </Button>
          )
        }
      />
      <PageBody>
        {isLoading ? (
          <Loading />
        ) : teams.length === 0 ? (
          <Empty icon={Building2} title="No teams yet" />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {teams.map((t) => {
              const members = memberships.filter(
                (m) => m.team_id === t.id && m.is_primary && activePeople.has(m.user_id),
              );
              const managers = memberships
                .filter((m) => m.team_id === t.id && m.role === "manager")
                .map((m) => people.find((p) => p.id === m.user_id));
              const s = stats.data?.get(t.id);
              return (
                <Button
                  variant="ghost"
                  key={t.id}
                  onClick={() => setOpenTeam(t.id)}
                  className={cn(
                    "block h-auto whitespace-normal rounded-lg border bg-card p-4 text-left sm:p-5 transition-shadow hover:shadow-panel",
                    !t.is_active && "opacity-60",
                  )}
                >
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                    <span className="flex min-w-0 items-center gap-2 break-words font-semibold">
                      <span className="size-3 rounded-sm" style={{ background: t.color }} />
                      {t.name}
                    </span>
                    {!t.is_active && <Badge variant="outline">Inactive</Badge>}
                  </div>
                  {t.description && (
                    <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">
                      {t.description}
                    </p>
                  )}
                  <p className="mt-3 text-xs text-muted-foreground">
                    Manager:{" "}
                    {managers.length ? managers.map((m) => personName(m)).join(", ") : "None"}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
                    {[
                      ["Members", members.length],
                      ["Leads", s?.total ?? 0],
                      ["Won", s?.won ?? 0],
                      ["Lost", s?.lost ?? 0],
                    ].map(([k, v]) => (
                      <div key={k as string} className="border-l pl-2 first:border-0">
                        <p className="text-lg font-semibold tabular-nums">{v}</p>
                        <p className="text-xs text-muted-foreground">{k}</p>
                      </div>
                    ))}
                  </div>
                </Button>
              );
            })}
          </div>
        )}
      </PageBody>
      <TeamDialog team={edit} onClose={() => setEdit(null)} />
      <TeamSheet teamId={openTeam} onClose={() => setOpenTeam(null)} onEdit={(t) => setEdit(t)} />
    </div>
  );
}

function TeamDialog({ team, onClose }: { team: Team | "new" | null; onClose: () => void }) {
  const me = useMe();
  const invalidate = useInvalidateTeams();
  const existing = team && team !== "new" ? team : null;
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [color, setColor] = useState(COLORS[0] ?? "");
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lastKey, setLastKey] = useState<string | null>(null);
  const key = team === "new" ? "new" : (existing?.id ?? null);
  if (key !== lastKey) {
    setLastKey(key);
    setName(existing?.name ?? "");
    setDesc(existing?.description ?? "");
    setColor(existing?.color ?? COLORS[0] ?? "");
    setActive(existing?.is_active ?? true);
  }
  async function save() {
    if (!name.trim()) return void toast.error("Team name is required");
    setBusy(true);
    const payload = {
      name: name.trim(),
      description: desc.trim() || null,
      color,
      ...(me.isAdmin ? { is_active: active } : {}),
    };
    const { error } = existing
      ? await supabase.from("teams").update(payload).eq("id", existing.id)
      : await supabase
          .from("teams")
          .insert({ ...payload, organization_id: me.profile.organization_id });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success(existing ? "Team updated" : "Team created");
    invalidate();
    onClose();
  }
  return (
    <Dialog open={!!team} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{existing ? "Edit team" : "New team"}</DialogTitle>
          <DialogDescription>Assign managers and members from the team panel.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label className="text-xs">Name *</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">Description</Label>
            <Textarea value={desc} onChange={(e) => setDesc(e.target.value)} rows={2} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {COLORS.map((c) => (
              <button
                key={c}
                onClick={() => setColor(c)}
                aria-label={`Color ${c}`}
                className={cn(
                  "size-7 rounded-md border-2",
                  color === c ? "border-foreground" : "border-transparent",
                )}
                style={{ background: c }}
              />
            ))}
          </div>
          {existing && me.isAdmin && (
            <label className="flex items-center justify-between rounded-lg border p-3 text-sm">
              Team active <Switch checked={active} onCheckedChange={setActive} />
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TeamSheet({
  teamId,
  onClose,
  onEdit,
}: {
  teamId: string | null;
  onClose: () => void;
  onEdit: (t: Team) => void;
}) {
  const me = useMe();
  const invalidate = useInvalidateTeams();
  const { data: teams = [] } = useTeams();
  const { data: memberships = [] } = useMemberships();
  const { data: people = [] } = usePeople();
  const [addMember, setAddMember] = useState<string | null>(null);
  const [addManager, setAddManager] = useState<string | null>(null);
  const [moving, setMoving] = useState<Person | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const team = teams.find((t) => t.id === teamId);
  const acts = useQuery({
    queryKey: ["team-activity", teamId],
    enabled: !!teamId,
    queryFn: async () => {
      if (!teamId) return [];
      const { data: leads } = await supabase
        .from("leads")
        .select("id, name")
        .eq("team_id", teamId)
        .limit(500);
      const ids = (leads ?? []).map((l) => l.id);
      if (!ids.length) return [];
      const names = new Map((leads ?? []).map((l) => [l.id, l.name]));
      const { data, error } = await supabase
        .from("lead_activities")
        .select("*")
        .in("lead_id", ids)
        .order("occurred_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return (data ?? []).map((a) => ({ ...a, lead_name: names.get(a.lead_id) ?? "" }));
    },
  });
  if (!team) return null;
  const canManage = canManageTeam(me, team.id);
  const members = memberships
    .filter((m) => m.team_id === team.id)
    .map((m) => ({ m, p: people.find((p) => p.id === m.user_id) }))
    .filter((x): x is { m: typeof x.m; p: Person } => !!x.p);
  const candidates = people.filter(
    (p) =>
      p.status === "active" &&
      p.primary_team_id !== team.id &&
      (me.isAdmin ||
        (p.role === "employee" &&
          p.primary_team_id &&
          me.managedTeamIds.includes(p.primary_team_id))),
  );
  const managerCandidates = people.filter(
    (p) =>
      p.status === "active" &&
      p.role === "manager" &&
      !memberships.some((m) => m.team_id === team.id && m.user_id === p.id && m.role === "manager"),
  );

  async function rpc(
    fn: "set_member_primary_team" | "add_team_manager" | "remove_team_manager",
    args: Record<string, string>,
  ) {
    const { error } = await supabase.rpc(fn, args as never);
    if (error) return void toast.error(error.message);
    toast.success("Team updated");
    invalidate();
  }
  async function deleteTeam() {
    if (!team) return;
    setDeleteBusy(true);
    const { error } = await supabase.rpc("delete_team", { _team_id: team.id });
    setDeleteBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Team deleted");
    setDeleting(false);
    invalidate();
    onClose();
  }

  return (
    <Sheet open={!!teamId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <span className="size-3 rounded-sm" style={{ background: team.color }} />
            {team.name}
          </SheetTitle>
          <p className="text-sm text-muted-foreground">
            Created {fmtDate(team.created_at)}
            {team.description ? ` · ${team.description}` : ""}
          </p>
        </SheetHeader>
        <div className="min-w-0 space-y-6 px-4 pb-8">
          <div className="grid grid-cols-2 gap-2">
            {canManage && (
              <Button variant="outline" onClick={() => onEdit(team)}>
                Edit team
              </Button>
            )}
            {me.isAdmin && (
              <Button
                variant="outline"
                className="text-destructive"
                onClick={() => setDeleting(true)}
              >
                <Trash2 /> Delete team
              </Button>
            )}
          </div>
          {me.isAdmin && (
            <Section title="Assign manager">
              <div className="grid grid-cols-1 gap-2 sm:flex">
                <div className="min-w-0 flex-1">
                  <PersonSelect
                    people={managerCandidates}
                    value={addManager}
                    onChange={setAddManager}
                    placeholder="People with the Manager role"
                  />
                </div>
                <Button
                  size="sm"
                  disabled={!addManager}
                  onClick={() => {
                    if (addManager) {
                      void rpc("add_team_manager", { _team_id: team.id, _user_id: addManager });
                      setAddManager(null);
                    }
                  }}
                >
                  <UserPlus /> Add
                </Button>
              </div>
            </Section>
          )}
          {canManage && team.is_active && (
            <Section title="Add employee to this team">
              <div className="grid grid-cols-1 gap-2 sm:flex">
                <div className="min-w-0 flex-1">
                  <PersonSelect
                    people={candidates}
                    value={addMember}
                    onChange={setAddMember}
                    placeholder="Moves their primary team here"
                  />
                </div>
                <Button
                  size="sm"
                  disabled={!addMember}
                  onClick={() => {
                    if (addMember) {
                      void rpc("set_member_primary_team", {
                        _user_id: addMember,
                        _team_id: team.id,
                      });
                      setAddMember(null);
                    }
                  }}
                >
                  <UserPlus /> Add
                </Button>
              </div>
            </Section>
          )}
          <Section title={`Members (${members.length})`}>
            <div className="divide-y rounded-lg border">
              {members.map(({ m, p }) => (
                <div
                  key={m.id}
                  className="flex flex-col items-start gap-2 p-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <PersonAvatar person={p} className="size-9 shrink-0" />
                    <div className="min-w-0">
                      <Link
                        to="/employees/$userId"
                        params={{ userId: p.id }}
                        className="text-sm font-medium hover:underline"
                      >
                        {personName(p)}
                      </Link>
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        <RoleBadge role={p.role} />
                        {m.role === "manager" && <Badge variant="outline">Team manager</Badge>}
                        {!m.is_primary && <Badge variant="outline">Secondary</Badge>}
                        {p.status !== "active" && (
                          <Badge variant="destructive" className="capitalize">
                            {p.status}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    {me.isAdmin && m.role === "manager" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void rpc("remove_team_manager", { _team_id: team.id, _user_id: p.id })
                        }
                      >
                        Remove manager
                      </Button>
                    )}
                    {canManage &&
                      m.is_primary &&
                      p.id !== me.id &&
                      (me.isAdmin || p.role === "employee") && (
                        <Button
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          onClick={() => setMoving(p)}
                          aria-label="Move to another team"
                        >
                          <UserMinus />
                        </Button>
                      )}
                  </div>
                </div>
              ))}
              {members.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">No members.</p>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              To remove someone, move them to another team — everyone keeps exactly one primary
              team.
            </p>
          </Section>
          <Section title="Recent team activity">
            {acts.isLoading ? (
              <Loading />
            ) : (acts.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">No activity.</p>
            ) : (
              (acts.data ?? []).map((a) => (
                <p key={a.id} className="break-words text-sm">
                  <span className="font-medium">{ACTIVITY_LABEL[a.type]}</span> · {a.lead_name} —{" "}
                  {a.description}{" "}
                  <span className="text-xs text-muted-foreground">{fmtDate(a.occurred_at)}</span>
                </p>
              ))
            )}
          </Section>
        </div>
        {moving && <MemberDialog person={moving} kind="team" onClose={() => setMoving(null)} />}
        <AlertDialog open={deleting} onOpenChange={setDeleting}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {team.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                Only empty teams without members, leads, territories or history can be deleted. For
                teams with history, use Edit team to deactivate instead.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteBusy}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={deleteBusy}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={(e) => {
                  e.preventDefault();
                  void deleteTeam();
                }}
              >
                {deleteBusy ? "Deleting…" : "Delete team"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
