import { LeadHeading } from "@/components/crm/lead-heading";
import { createFileRoute, ClientOnly } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { toast } from "sonner";
import { AlertTriangle, Edit3, Hexagon, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useMe, canManageTeam } from "@/hooks/use-me";
import {
  useOrgSettings,
  usePeople,
  useTeams,
  useTeamsMap,
  personName,
} from "@/hooks/use-directory";
import { mapLeadsQueryOptions, territoriesQueryOptions, type Territory } from "@/hooks/use-leads";
import type { CrmMapHandle, MapMode } from "@/components/map/types";
import { Empty, Loading, NONE, PersonSelect, StatusBadge, fmtDate } from "@/components/crm/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";
import { errMsg } from "@/lib/crm";
import { useIsMobile } from "@/hooks/use-mobile";

const CrmMap = lazy(() => import("@/components/map/crm-map"));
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

export const Route = createFileRoute("/_authenticated/_app/territories")({
  validateSearch: z.object({ id: z.string().optional() }),
  head: () => ({
    meta: [
      { title: "Territories · SIMEX CRM" },
      { name: "description", content: "Draw, assign and review sales territories on the map." },
      { property: "og:title", content: "Territories · SIMEX CRM" },
      {
        property: "og:description",
        content: "Draw, assign and review sales territories on the map.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TerritoriesPage,
});

type Draft = {
  id: string | null;
  name: string;
  description: string;
  team_id: string | null;
  assigned_to: string | null;
  color: string;
  status: "active" | "inactive";
  geojson: unknown | null;
};

function TerritoriesPage() {
  const me = useMe();
  const search = Route.useSearch();
  const qc = useQueryClient();
  const mapRef = useRef<CrmMapHandle>(null);
  const { data: org } = useOrgSettings();
  const { data: teams = [] } = useTeams();
  const teamsMap = useTeamsMap();
  const { data: people = [] } = usePeople();
  const terrQ = useQuery(territoriesQueryOptions);
  const leadsQ = useQuery(mapLeadsQueryOptions({}));
  const [selected, setSelected] = useState<string | null>(search.id ?? null);
  const [mode, setMode] = useState<MapMode>("browse");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [overlaps, setOverlaps] = useState<{ id: string; name: string; overlap_sq_km: number }[]>(
    [],
  );
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Territory | null>(null);
  const isMobile = useIsMobile(1024);
  const [boundaryView, setBoundaryView] = useState(false);
  const [drawPoints, setDrawPoints] = useState(0);
  const detailsReady = !!draft && (mode === "edit" || !!draft.geojson);

  const canCreate = me.isAdmin || me.managedTeamIds.length > 0;
  const territories = useMemo(() => terrQ.data ?? [], [terrQ.data]);
  const sel = territories.find((t) => t.id === selected) ?? null;
  const leads = useMemo(() => leadsQ.data ?? [], [leadsQ.data]);
  const leadCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of leads)
      if (l.territory_id) m.set(l.territory_id, (m.get(l.territory_id) ?? 0) + 1);
    return m;
  }, [leads]);

  useEffect(() => {
    if (search.id) setSelected(search.id);
  }, [search.id]);

  const mapTerritories = useMemo(
    () =>
      territories
        .filter((t) => !(mode === "edit" && draft?.id === t.id))
        .map((t) => ({
          id: t.id,
          name: t.name,
          color: t.color,
          geojson: t.boundary_geojson,
          status: t.status,
        })),
    [territories, mode, draft?.id],
  );
  const mapLeads = useMemo(
    () =>
      leads
        .filter((l) => l.latitude != null && (!sel || l.territory_id === sel.id))
        .map((l) => ({
          id: l.id,
          name: l.name,
          lat: l.latitude!,
          lng: l.longitude!,
          status: l.status,
          priority: l.priority,
        })),
    [leads, sel],
  );

  async function checkOverlaps(geojson: unknown, excludeId: string | null) {
    const { data, error } = await supabase.rpc("check_territory_overlaps", {
      _geojson: geojson as never,
      ...(excludeId ? { _exclude_id: excludeId } : {}),
    });
    if (error) {
      toast.error(error.message);
      return;
    }
    setOverlaps(data ?? []);
  }

  function startNew() {
    const team = me.isAdmin ? (me.profile.primary_team_id ?? null) : (me.managedTeamIds[0] ?? null);
    setDraft({
      id: null,
      name: "",
      description: "",
      team_id: team,
      assigned_to: null,
      color: COLORS[territories.length % COLORS.length]!,
      status: "active",
      geojson: null,
    });
    setOverlaps([]);
    setSelected(null);
    setMode("draw");
    setBoundaryView(false);
  }
  function startEdit(t: Territory) {
    setDraft({
      id: t.id,
      name: t.name,
      description: t.description ?? "",
      team_id: t.team_id,
      assigned_to: t.assigned_to,
      color: t.color,
      status: t.status,
      geojson: t.boundary_geojson,
    });
    setOverlaps([]);
    setMode("edit");
    setBoundaryView(false);
  }
  function cancel() {
    setDraft(null);
    setMode("browse");
    setOverlaps([]);
  }

  async function save() {
    if (!draft) return;
    const geo =
      mode === "edit" ? (mapRef.current?.getEditGeojson() ?? draft.geojson) : draft.geojson;
    if (!geo) return void toast.error("Draw the territory boundary on the map first");
    if (!draft.name.trim()) return void toast.error("Give the territory a name");
    setBusy(true);
    const { data, error } = await supabase.rpc("save_territory", {
      _id: draft.id as string,
      _name: draft.name.trim(),
      _description: draft.description,
      _team_id: draft.team_id as string,
      _assigned_to: draft.assigned_to as string,
      _color: draft.color,
      _status: draft.status,
      _geojson: geo as never,
    });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success("Territory saved");
    void qc.invalidateQueries({ queryKey: ["territories"] });
    void qc.invalidateQueries({ queryKey: ["leads"] });
    setSelected(data as string);
    cancel();
  }

  async function del(t: Territory) {
    const { error } = await supabase.rpc("delete_territory", { _id: t.id });
    if (error) return void toast.error(errMsg(error));
    toast.success("Territory deleted");
    setSelected(null);
    setConfirmDelete(null);
    void qc.invalidateQueries({ queryKey: ["territories"] });
    void qc.invalidateQueries({ queryKey: ["leads"] });
  }

  const teamOptions = teams.filter(
    (t) => t.is_active && (me.isAdmin || me.managedTeamIds.includes(t.id)),
  );
  const assignable = people.filter(
    (p) => p.status === "active" && (!draft?.team_id || p.primary_team_id === draft.team_id),
  );

  return (
    <div className="isolate flex h-full min-h-0 flex-col lg:flex-row">
      <aside
        className={cn(
          "flex min-h-0 w-full shrink-0 flex-col border-b bg-card lg:h-full lg:w-96 lg:border-b-0 lg:border-r",
          detailsReady && !boundaryView ? "h-full" : draft ? "h-[30%]" : "h-[44%]",
        )}
      >
        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b p-3 sm:p-4">
          <div>
            <h1 className="text-lg font-semibold">Territories</h1>
            <p className="text-xs text-muted-foreground">Areas are stored as real map geometry.</p>
          </div>
          {canCreate && !draft && (
            <Button size="sm" onClick={startNew}>
              <Plus /> Draw
            </Button>
          )}
          {detailsReady && isMobile && (
            <Button variant="outline" size="sm" onClick={() => setBoundaryView((v) => !v)}>
              {boundaryView ? "Details" : "Boundary"}
            </Button>
          )}
        </div>

        {draft ? (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            <div className="rounded-lg border bg-accent p-3 text-sm text-accent-foreground">
              {mode === "draw" &&
                !draft.geojson &&
                "Tap the map to place corners, then tap Finish shape (or the first point) to close it."}
              {mode === "draw" &&
                !!draft.geojson &&
                "Boundary drawn. Fill in the details and save, or draw again."}
              {mode === "edit" && "Drag the corner handles on the map to reshape the boundary."}
            </div>
            <div className="space-y-1.5">
              <Label>Name *</Label>
              <Input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Description</Label>
              <Textarea
                rows={2}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Owning team{!me.isAdmin && " *"}</Label>
              <Select
                value={draft.team_id ?? NONE}
                onValueChange={(v) =>
                  setDraft({ ...draft, team_id: v === NONE ? null : v, assigned_to: null })
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {me.isAdmin && <SelectItem value={NONE}>No team</SelectItem>}
                  {teamOptions.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Assigned employee</Label>
              <PersonSelect
                people={assignable}
                value={draft.assigned_to}
                onChange={(v) => setDraft({ ...draft, assigned_to: v })}
                allowNone
                noneLabel="Whole team"
              />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select
                  value={draft.status}
                  onValueChange={(v) => setDraft({ ...draft, status: v as Draft["status"] })}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Color</Label>
                <div className="flex flex-wrap gap-1.5">
                  {COLORS.map((c) => (
                    <Button
                      variant="ghost"
                      size="icon"
                      key={c}
                      onClick={() => setDraft({ ...draft, color: c })}
                      aria-label={`Color ${c}`}
                      className={cn(
                        "size-9 rounded-md border-2",
                        draft.color === c ? "border-foreground" : "border-transparent",
                      )}
                      style={{ background: c }}
                    />
                  ))}
                </div>
              </div>
            </div>
            {mode === "edit" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const g = mapRef.current?.getEditGeojson();
                  if (g) void checkOverlaps(g, draft.id);
                }}
              >
                Check overlaps
              </Button>
            )}
            {overlaps.length > 0 && (
              <div className="rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
                <p className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="size-4 text-warning" /> Overlaps existing territories
                </p>
                {overlaps.map((o) => (
                  <p key={o.id} className="text-xs">
                    {o.name} · {o.overlap_sq_km.toFixed(3)} km² shared
                  </p>
                ))}
                <p className="mt-1 text-xs text-muted-foreground">
                  You can still save. A lead inside overlapping areas is labelled with the oldest
                  territory.
                </p>
              </div>
            )}
            <div className="sticky bottom-0 grid grid-cols-2 gap-2 border-t bg-card py-3 [&>button:last-child]:col-span-2">
              <Button variant="ghost" onClick={cancel}>
                <X /> Cancel
              </Button>
              {mode === "draw" && draft.geojson != null && (
                <Button variant="outline" onClick={() => setDraft({ ...draft, geojson: null })}>
                  <Pencil /> Redraw
                </Button>
              )}
              <Button className="flex-1" onClick={save} disabled={busy}>
                {busy && <Loader2 className="animate-spin" />} Save territory
              </Button>
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {terrQ.isLoading && <Loading />}
            {!terrQ.isLoading && territories.length === 0 && (
              <div className="p-2">
                <Empty
                  icon={Hexagon}
                  title="No territories yet"
                  description={
                    canCreate
                      ? "Draw the first one on the map."
                      : "Your manager hasn't assigned you a territory yet."
                  }
                />
              </div>
            )}
            {territories.map((t) => (
              <button
                key={t.id}
                onClick={() => setSelected(t.id === selected ? null : t.id)}
                className={cn(
                  "w-full rounded-lg border border-transparent p-3 text-left hover:bg-accent",
                  selected === t.id && "border-primary/40 bg-accent",
                )}
              >
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                  <span className="flex min-w-0 items-center gap-2 break-words font-medium">
                    <span className="size-3 rounded-sm" style={{ background: t.color }} />
                    {t.name}
                  </span>
                  {t.status === "inactive" && <Badge variant="outline">Inactive</Badge>}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {teamsMap.get(t.team_id ?? "")?.name ?? "No team"} ·{" "}
                  {t.assigned_to
                    ? personName(people.find((p) => p.id === t.assigned_to))
                    : "Whole team"}
                  {" · "}
                  {leadCount.get(t.id) ?? 0} leads · {t.area_sq_km?.toFixed(2)} km²
                </p>
              </button>
            ))}
          </div>
        )}

        {sel && !draft && (
          <div className="max-h-[55%] shrink-0 space-y-3 overflow-y-auto border-t p-3 sm:p-4">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <h2 className="font-semibold">{sel.name}</h2>
              <span className="text-xs text-muted-foreground">
                Created {fmtDate(sel.created_at)}
              </span>
            </div>
            {sel.description && <p className="text-sm text-muted-foreground">{sel.description}</p>}
            <p className="text-xs text-muted-foreground">
              Reassigning a territory never changes who owns its leads.
            </p>
            <div className="max-h-32 space-y-1 overflow-y-auto">
              {leads
                .filter((l) => l.territory_id === sel.id)
                .slice(0, 30)
                .map((l) => (
                  <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                    <div>
                      <LeadHeading lead={l} />
                    </div>
                    <StatusBadge status={l.status} className="text-[11px]" />
                  </div>
                ))}
            </div>
            {canManageTeam(me, sel.team_id) && (sel.team_id || me.isAdmin) && (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  onClick={() => startEdit(sel)}
                >
                  <Edit3 /> Edit / reassign
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setConfirmDelete(sel)}
                >
                  <Trash2 /> Delete
                </Button>
              </div>
            )}
          </div>
        )}
      </aside>

      <div
        className={cn(
          "relative min-h-0 min-w-0 flex-1",
          detailsReady && !boundaryView && "hidden lg:block",
        )}
      >
        <ClientOnly fallback={<Loading label="Loading map…" className="h-full" />}>
          <Suspense fallback={<Loading label="Loading map…" className="h-full" />}>
            <CrmMap
              ref={mapRef}
              tileUrl={
                org?.settings?.map_tile_url ?? "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              }
              attribution={
                org?.settings?.map_tile_attribution ?? "&copy; OpenStreetMap contributors"
              }
              center={[
                org?.settings?.map_center_lat ?? 23.8103,
                org?.settings?.map_center_lng ?? 90.4125,
              ]}
              zoom={org?.settings?.map_default_zoom ?? 11}
              leads={mapLeads}
              territories={mapTerritories}
              highlightedTerritoryId={selected}
              employees={[]}
              activities={[]}
              layers={{
                leads: mode === "browse",
                territories: true,
                employees: false,
                activities: false,
              }}
              mode={mode === "draw" && draft?.geojson ? "browse" : mode}
              editGeojson={draft?.geojson ?? undefined}
              editColor={draft?.color ?? "#2563eb"}
              onTerritoryClick={(id) => !draft && setSelected(id)}
              onDrawProgress={setDrawPoints}
              onDrawn={(g) => {
                setDraft((d) => (d ? { ...d, geojson: g } : d));
                setBoundaryView(false);
                void checkOverlaps(g, null);
              }}
            />
          </Suspense>
        </ClientOnly>
        {draft && mode === "draw" && draft.geojson == null && (
          <div className="absolute bottom-4 left-1/2 z-20 grid w-[min(22rem,calc(100%-1.5rem))] -translate-x-1/2 grid-cols-[auto_1fr_1fr] items-center gap-2 rounded-lg border bg-card p-2 shadow-panel">
            <span className="px-1 text-xs tabular-nums text-muted-foreground" aria-live="polite">
              {drawPoints} {drawPoints === 1 ? "point" : "points"}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={drawPoints === 0}
              onClick={() => mapRef.current?.undoPoint()}
            >
              Undo point
            </Button>
            <Button
              size="sm"
              disabled={drawPoints < 3}
              onClick={() => mapRef.current?.finishDraw()}
            >
              Finish shape
            </Button>
          </div>
        )}
        {draft && mode === "draw" && draft.geojson != null && (
          <div className="absolute bottom-3 left-3 right-3 z-20 rounded-lg border bg-card px-3 py-1.5 text-xs shadow-panel sm:bottom-8 sm:text-sm">
            Boundary ready — save it from the panel
          </div>
        )}
      </div>

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {confirmDelete?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Leads inside keep their owners; only their territory label is recalculated. To keep
              history, set it Inactive instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => confirmDelete && del(confirmDelete)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
