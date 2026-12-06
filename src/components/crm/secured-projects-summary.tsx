import { useDeferredValue, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, Lock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { usePeople, useTeams, personName } from "@/hooks/use-directory";
import { territoriesQueryOptions } from "@/hooks/use-leads";
import { useMe } from "@/hooks/use-me";
import { useIsMobile } from "@/hooks/use-mobile";
import { securedProjectsOptions } from "@/hooks/use-secured-projects";
import { securedMoney } from "@/lib/secured-money";
import { LeadHeading } from "./lead-heading";
import { fmtDate } from "./common";

type Filters = {
  employee: string;
  team: string;
  territory: string;
  search: string;
  from: string;
  to: string;
  sort: string;
};
const defaults: Filters = {
  employee: "",
  team: "",
  territory: "",
  search: "",
  from: "",
  to: "",
  sort: "value",
};
const selectStyle = "h-9 min-w-0 w-full rounded-md border bg-background px-2 text-sm";

export function SecuredProjectsSummary({
  onLocate,
}: {
  onLocate?: (id: string, latitude: number, longitude: number) => void;
}) {
  const me = useMe();
  const mobile = useIsMobile(1024);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const [eligible, setEligible] = useState(false);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState(defaults);
  const search = useDeferredValue(filters.search);
  const scope = { user: me.id, org: me.profile.organization_id };
  const summary = useQuery(securedProjectsOptions(scope));
  const results = useQuery({
    ...securedProjectsOptions(scope, {
      ...(filters.employee ? { _employee: filters.employee } : {}),
      ...(filters.team ? { _team: filters.team } : {}),
      ...(filters.territory ? { _territory: filters.territory } : {}),
      ...(filters.from && !eligible ? { _from: filters.from } : {}),
      ...(filters.to && !eligible ? { _to: filters.to } : {}),
      _search: search,
      _sort: filters.sort,
      _page: page,
      _eligible: eligible,
      _include_rows: true,
    }),
    enabled: open,
  });
  const { data: people = [] } = usePeople();
  const { data: teams = [] } = useTeams();
  const { data: territories = [] } = useQuery({ ...territoriesQueryOptions, enabled: open });
  const allowedTeams = teams.filter((team) => me.isAdmin || me.managedTeamIds.includes(team.id));
  const allowedPeople = people.filter(
    (person) =>
      person.id !== me.id &&
      (me.isAdmin ||
        (person.primary_team_id && me.managedTeamIds.includes(person.primary_team_id))),
  );
  const filtered = [
    filters.employee,
    filters.team,
    filters.territory,
    filters.from,
    filters.to,
    search,
  ].some(Boolean);
  const preference = `simex-secured-projects-expanded:${me.id}`;
  const showExpanded = expanded ?? !mobile;
  useEffect(() => {
    try {
      const saved = localStorage.getItem(preference);
      if (saved !== null) setExpanded(saved === "true");
    } catch {
      /* A browser may block storage. */
    }
  }, [preference]);

  function toggleExpanded() {
    const next = !showExpanded;
    setExpanded(next);
    try {
      localStorage.setItem(preference, String(next));
    } catch {
      /* Retain the current session preference. */
    }
  }

  function change<K extends keyof Filters>(key: K, value: Filters[K]) {
    setPage(0);
    setFilters((previous) => ({ ...previous, [key]: value }));
  }

  return (
    <>
      <section
        aria-label="Locked-in projects summary"
        className="w-fit max-w-full rounded-lg border bg-card p-2 text-card-foreground shadow-sm"
      >
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-auto min-h-8 min-w-0 whitespace-normal text-left"
            onClick={() => setOpen(true)}
          >
            <Lock className="text-emerald-600" />
            <span className="text-xs font-semibold">Locked-In Value</span>
            <strong className="break-all tabular-nums text-emerald-700 dark:text-emerald-400">
              {securedMoney(summary.data?.total)}
            </strong>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0"
            onClick={toggleExpanded}
            aria-expanded={showExpanded}
            aria-label={showExpanded ? "Collapse locked-in summary" : "Expand locked-in summary"}
          >
            {showExpanded ? <ChevronDown /> : <ChevronUp />}
          </Button>
        </div>
        {showExpanded && (
          <div className="space-y-1 px-2 pb-1 text-xs">
            {summary.isError ? (
              <p role="status">Secured totals unavailable.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  <span>
                    Secured projects <strong>{summary.data?.count ?? "—"}</strong>
                  </span>
                  <span>
                    Locked In This Month <strong>{securedMoney(summary.data?.month)}</strong>
                  </span>
                </div>
                <p className="text-muted-foreground">All authorized projects</p>
              </>
            )}
            <Button
              variant="link"
              size="sm"
              className="h-auto px-0 text-xs"
              onClick={() => setOpen(true)}
            >
              View Locked-In Projects
            </Button>
          </div>
        )}
      </section>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="sm:max-w-3xl"
          container={typeof document === "undefined" ? null : document.fullscreenElement}
        >
          <DialogHeader>
            <DialogTitle>
              {eligible ? "Completed projects eligible for review" : "Locked-In Projects"}
            </DialogTitle>
            <DialogDescription>
              {eligible
                ? "These leads have a positive project value and 100% progress. Review each lead before locking it in."
                : "Secured project value for leads you can access. Includes projects without map coordinates."}
            </DialogDescription>
          </DialogHeader>
          {(me.isAdmin || me.isManager) && (
            <Button
              variant="outline"
              className="w-fit max-w-full"
              onClick={() => {
                setPage(0);
                setFilters(defaults);
                setEligible(!eligible);
              }}
            >
              {eligible ? "View locked-in projects" : "Review historical eligible leads"}
            </Button>
          )}
          <div className="grid min-w-0 grid-cols-1 gap-2 min-[400px]:grid-cols-2 sm:grid-cols-3">
            <Input
              aria-label="Search projects"
              placeholder="Company or project name"
              maxLength={200}
              value={filters.search}
              onChange={(e) => change("search", e.target.value)}
            />
            <select
              aria-label="Sort projects"
              className={selectStyle}
              value={filters.sort}
              onChange={(e) => change("sort", e.target.value)}
            >
              <option value="value">Highest value</option>
              {!eligible && <option value="date">Newest lock-in</option>}
              <option value="company">Company name</option>
            </select>
            <select
              aria-label="Employee scope"
              className={selectStyle}
              value={filters.employee}
              onChange={(e) => change("employee", e.target.value)}
            >
              <option value="">All authorized projects</option>
              <option value={me.id}>My assigned and shared projects</option>
              {allowedPeople.map((person) => (
                <option key={person.id} value={person.id}>
                  {personName(person)}
                </option>
              ))}
            </select>
            {allowedTeams.length > 0 && (
              <select
                aria-label="Team"
                className={selectStyle}
                value={filters.team}
                onChange={(e) => change("team", e.target.value)}
              >
                <option value="">All available teams</option>
                {allowedTeams.map((team) => (
                  <option key={team.id} value={team.id}>
                    {team.name}
                  </option>
                ))}
              </select>
            )}
            {territories.length > 0 && (
              <select
                aria-label="Territory"
                className={selectStyle}
                value={filters.territory}
                onChange={(e) => change("territory", e.target.value)}
              >
                <option value="">All available territories</option>
                {territories.map((territory) => (
                  <option key={territory.id} value={territory.id}>
                    {territory.name}
                  </option>
                ))}
              </select>
            )}
            {!eligible && (
              <>
                <label className="min-w-0 text-xs">
                  Locked in from
                  <Input
                    aria-label="Locked in from"
                    type="date"
                    value={filters.from}
                    max={filters.to || undefined}
                    onChange={(e) => change("from", e.target.value)}
                  />
                </label>
                <label className="min-w-0 text-xs">
                  Locked in through
                  <Input
                    aria-label="Locked in through"
                    type="date"
                    value={filters.to}
                    min={filters.from || undefined}
                    onChange={(e) => change("to", e.target.value)}
                  />
                </label>
              </>
            )}
          </div>
          <div className="space-y-2" aria-live="polite">
            {results.isPending ? (
              <p className="text-sm">Loading projects…</p>
            ) : results.isError ? (
              <p role="alert" className="text-sm text-destructive">
                Unable to load secured projects.
              </p>
            ) : (
              results.data && (
                <>
                  <p className="text-sm font-medium">
                    {filtered
                      ? "Filtered subtotal"
                      : eligible
                        ? "Eligible project value"
                        : "Total locked-in value"}{" "}
                    · {securedMoney(results.data.total)} · {results.data.count} projects
                  </p>
                  {!results.data.rows.length && (
                    <p className="text-sm text-muted-foreground">No projects match this view.</p>
                  )}
                  <ul className="divide-y rounded-md border empty:hidden">
                    {results.data.rows.map((row) => (
                      <li key={row.id} className="flex flex-wrap justify-between gap-2 p-3">
                        <div className="min-w-0">
                          <LeadHeading lead={row} />
                          <p className="text-xs text-muted-foreground">
                            {row.progress}% · Owner{" "}
                            {row.owner_id
                              ? personName(people.find((person) => person.id === row.owner_id))
                              : "Unassigned"}
                            {row.team_id
                              ? ` · ${teams.find((team) => team.id === row.team_id)?.name ?? "Team assigned"}`
                              : ""}
                          </p>
                          {row.locked_in_at && (
                            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                              Locked In · {fmtDate(row.locked_in_at)}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-sm tabular-nums">
                            {securedMoney(row.amount)}
                          </strong>
                          <Button size="sm" variant="ghost" asChild>
                            <Link to="/leads/$leadId" params={{ leadId: row.id }}>
                              {eligible ? "Review lead" : "View lead"}
                            </Link>
                          </Button>
                          {row.latitude !== null &&
                            row.longitude !== null &&
                            (onLocate ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  const { latitude, longitude } = row;
                                  if (latitude === null || longitude === null) return;
                                  setOpen(false);
                                  onLocate(row.id, latitude, longitude);
                                }}
                              >
                                <MapPin /> Locate on Map
                              </Button>
                            ) : (
                              <Button size="sm" variant="ghost" asChild>
                                <Link to="/map" search={{ lead: row.id }}>
                                  <MapPin /> Locate on Map
                                </Link>
                              </Button>
                            ))}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {(page > 0 || (page + 1) * 25 < results.data.count) && (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={page === 0}
                        onClick={() => setPage(Math.max(0, page - 1))}
                      >
                        Previous
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={(page + 1) * 25 >= results.data.count}
                        onClick={() => setPage(page + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  )}
                </>
              )
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
