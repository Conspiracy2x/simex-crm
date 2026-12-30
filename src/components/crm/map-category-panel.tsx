import { displayTaskTitle } from "@/lib/task-display";
import { Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { Eye, EyeOff, Focus, MapPinOff, X } from "lucide-react";
import type { MapEmployee } from "@/components/map/types";
import type { MapCategory } from "@/lib/map-layer-rules";
import type { Person } from "@/hooks/use-directory";
import { personName } from "@/hooks/use-directory";
import { TASK_STATUSES, type Tables } from "@/lib/crm";
import { TimeAgo } from "@/components/crm/common";
import { PersonAvatar } from "@/components/crm/person-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type MemberRow = { person: Person; teamName: string | null; location: MapEmployee | null };
export type TaskRow = {
  task: Tables<"tasks">;
  leadName: string | null;
  position: { lat: number; lng: number } | null;
  assignee: Person | null;
};
export type TerritoryRow = {
  id: string;
  name: string;
  color: string;
  status: string;
  teamName: string | null;
  leadCount: number;
  hidden: boolean;
};

const TITLES: Record<MapCategory, string> = {
  employees: "Employees",
  managers: "Managers",
  siteVisits: "Site visits",
  territories: "Territories",
  tasks: "Tasks",
};
const ZONE_LABEL = {
  inside: "Inside territory",
  outside: "Outside territory",
  none: "Unassigned territory",
};
const taskStatusLabel = (s: string) => TASK_STATUSES.find((x) => x.value === s)?.label ?? s;

export function MapCategoryPanel({
  category,
  mobile,
  members,
  tasks,
  territories,
  selectedId,
  canOpenProfiles,
  onSelect,
  onLocateMember,
  onOpenMemberHistory,
  historyMemberIds,
  onClose,
  onOpenLead,
  onOpenTask,
  onOpenTerritory,
  onToggleTerritory,
}: {
  category: MapCategory;
  mobile: boolean;
  members: MemberRow[];
  tasks: TaskRow[];
  territories: TerritoryRow[];
  selectedId: string | null;
  canOpenProfiles: boolean;
  onSelect: (id: string) => void;
  onLocateMember: (id: string) => void;
  onOpenMemberHistory: (id: string) => void;
  historyMemberIds: string[];
  onClose: () => void;
  onOpenLead: (id: string) => void;
  onOpenTask: (id: string) => void;
  onOpenTerritory: (id: string) => void;
  onToggleTerritory: (id: string) => void;
}) {
  const isMembers = category === "employees" || category === "managers";
  const isTasks = category === "tasks" || category === "siteVisits";
  const count = isMembers ? members.length : isTasks ? tasks.length : territories.length;
  const located = isMembers
    ? members.filter((m) => m.location).length
    : isTasks
      ? tasks.filter((t) => t.position).length
      : territories.filter((t) => !t.hidden).length;
  return (
    <section
      aria-label={`${TITLES[category]} on the map`}
      data-testid="map-category-panel"
      className={cn(
        "pointer-events-auto absolute z-30 flex flex-col overflow-hidden border bg-card shadow-panel animate-in fade-in-0 duration-200",
        mobile
          ? "inset-x-0 bottom-0 max-h-[46%] rounded-t-2xl slide-in-from-bottom-4"
          : "left-16 top-[4.25rem] max-h-[calc(100%-5.5rem)] w-80 rounded-xl slide-in-from-top-2",
      )}
    >
      {mobile && <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-border" />}
      <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{TITLES[category]}</h2>
          <p className="text-xs text-muted-foreground">
            {count} total ·{" "}
            {category === "territories" ? `${located} shown` : `${located} on the map`}
          </p>
        </div>
        <Button
          size="icon"
          variant="ghost"
          className="size-9"
          onClick={onClose}
          aria-label={`Close ${TITLES[category]} panel`}
        >
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {count === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            {isMembers
              ? "No one in your scope yet."
              : isTasks
                ? `No open ${category === "siteVisits" ? "site visits" : "tasks"}.`
                : "No territories yet."}
          </p>
        )}
        <ul className="space-y-1">
          {isMembers &&
            members.map((m) => {
              const sel = selectedId === m.person.id;
              return (
                <li key={m.person.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(m.person.id)}
                    aria-current={sel || undefined}
                    className={cn(
                      "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent",
                      sel && "bg-accent ring-1 ring-primary/40",
                    )}
                  >
                    <PersonAvatar person={m.person} className="size-9" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {personName(m.person)}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {m.person.job_title ||
                          (m.person.role === "manager" ? "Manager" : "Employee")}
                      </span>
                    </span>
                    <span className="text-right text-[11px] leading-tight text-muted-foreground">
                      {m.location ? (
                        <TimeAgo date={m.location.recordedAt} />
                      ) : (
                        <span className="inline-flex items-center gap-1">
                          <MapPinOff className="size-3" /> No location
                        </span>
                      )}
                    </span>
                  </button>
                  {sel && (
                    <div className="mx-2.5 mb-2 mt-1 space-y-1.5 rounded-lg border bg-muted/40 p-3 text-xs">
                      <Detail label="Team">{m.teamName ?? "No team"}</Detail>
                      {m.location ? (
                        <>
                          <Detail label="Updated">
                            {format(new Date(m.location.recordedAt), "d MMM, h:mm a")}
                            {m.location.stale && (
                              <Badge variant="outline" className="ml-1.5 h-4 px-1 text-[10px]">
                                Stale
                              </Badge>
                            )}
                          </Detail>
                          <Detail label="Zone">{ZONE_LABEL[m.location.zone ?? "none"]}</Detail>
                          <Detail label="Position">
                            <span className="font-mono">
                              {m.location.lat.toFixed(5)}, {m.location.lng.toFixed(5)}
                            </span>
                          </Detail>
                          <Detail label="Accuracy">
                            {m.location.accuracy ? `±${Math.round(m.location.accuracy)} m` : "—"}
                          </Detail>
                        </>
                      ) : (
                        <p className="text-muted-foreground">
                          {m.person.location_sharing
                            ? "No recent authorized location is available."
                            : "Location sharing is disabled."}
                        </p>
                      )}
                      {m.location && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={() => onLocateMember(m.person.id)}
                        >
                          Locate on Map
                        </Button>
                      )}
                      {historyMemberIds.includes(m.person.id) && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={() => onOpenMemberHistory(m.person.id)}
                        >
                          View Travel History
                        </Button>
                      )}
                      {canOpenProfiles && (
                        <Button asChild size="sm" variant="outline" className="mt-1 h-9 w-full">
                          <Link to="/employees/$userId" params={{ userId: m.person.id }}>
                            Open profile
                          </Link>
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          {isTasks &&
            tasks.map((t) => {
              const sel = selectedId === t.task.id;
              const overdue = t.task.due_at && new Date(t.task.due_at).getTime() < Date.now();
              return (
                <li key={t.task.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(t.task.id)}
                    aria-current={sel || undefined}
                    className={cn(
                      "w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent",
                      sel && "bg-accent ring-1 ring-primary/40",
                    )}
                  >
                    <span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                      <span className="truncate text-sm font-medium">
                        {displayTaskTitle(t.task, t.leadName)}
                      </span>
                      <Badge variant="outline" className="h-5 shrink-0 px-1.5 text-[10px]">
                        {taskStatusLabel(t.task.status)}
                      </Badge>
                    </span>
                    <span className="mt-0.5 grid grid-cols-[minmax(0,1fr)_auto] gap-2 text-xs text-muted-foreground">
                      <span className="truncate">
                        {t.assignee ? personName(t.assignee) : "Unassigned"}
                        {category === "tasks" && t.leadName ? ` · ${t.leadName}` : ""}
                      </span>
                      <span className={cn("shrink-0", overdue && "font-medium text-destructive")}>
                        {t.task.due_at
                          ? format(new Date(t.task.due_at), "d MMM, h:mm a")
                          : "No date"}
                      </span>
                    </span>
                    {!t.position && (
                      <span className="mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MapPinOff className="size-3" /> No map location
                      </span>
                    )}
                  </button>
                  {sel && (
                    <div className="mx-2.5 mb-2 mt-1 grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9"
                        onClick={() => onOpenTask(t.task.id)}
                      >
                        {category === "siteVisits" ? "Visit details" : "Task details"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-9"
                        disabled={!t.task.lead_id}
                        onClick={() => t.task.lead_id && onOpenLead(t.task.lead_id)}
                      >
                        Open lead
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          {category === "territories" &&
            territories.map((t) => {
              const sel = selectedId === t.id;
              return (
                <li
                  key={t.id}
                  className={cn(
                    "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 rounded-lg transition-colors hover:bg-accent",
                    sel && "bg-accent ring-1 ring-primary/40",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelect(t.id)}
                    aria-current={sel || undefined}
                    className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 px-2.5 py-2 text-left"
                  >
                    <span
                      className={cn("size-3.5 rounded-sm border", t.hidden && "opacity-30")}
                      style={{ background: t.color }}
                    />
                    <span className="min-w-0">
                      <span
                        className={cn(
                          "block truncate text-sm font-medium",
                          t.hidden && "text-muted-foreground",
                        )}
                      >
                        {t.name}
                      </span>
                      <span className="block truncate text-xs capitalize text-muted-foreground">
                        {t.teamName ?? "No team"} · {t.leadCount} leads · {t.status}
                      </span>
                    </span>
                  </button>
                  <span className="flex items-center pr-1">
                    {sel && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-9"
                        onClick={() => onOpenTerritory(t.id)}
                        aria-label={`Details for ${t.name}`}
                      >
                        <Focus />
                      </Button>
                    )}
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-9"
                      onClick={() => onToggleTerritory(t.id)}
                      aria-label={`${t.hidden ? "Show" : "Hide"} ${t.name}`}
                      aria-pressed={!t.hidden}
                    >
                      {t.hidden ? <EyeOff /> : <Eye />}
                    </Button>
                  </span>
                </li>
              );
            })}
        </ul>
      </div>
    </section>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[72px_minmax(0,1fr)] gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}
