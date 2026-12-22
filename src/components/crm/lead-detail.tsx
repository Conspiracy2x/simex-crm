import { CustomerAchievements } from "./customer-achievements";
import { CustomerSupplies } from "./customer-supplies";
import { useCustomerLogos } from "@/lib/customer-logos";
import { CustomerBusiness, CustomerLocations } from "./customer-workspace";
import { LeadHeading } from "./lead-heading";
import { LeadLockIn } from "./lead-lock-in";
import { LeadActionsMenu, type LeadAction } from "./lead-actions-menu";
import { LeadProgress } from "./lead-progress";
import { AssetWorkspace } from "./asset-workspace";
import { LeadFileManager } from "./lead-file-manager";
import { LeadCommunications } from "@/components/comm/lead-communications";
import { leadCommEventsOptions } from "@/lib/comm/data";
import { PersonIdentity } from "./person-avatar";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Phone,
  Mail,
  UserPlus,
  X,
  Users,
  Circle,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
import { useMe } from "@/hooks/use-me";
import { usePeopleMap, useTeamsMap, personName } from "@/hooks/use-directory";
import {
  leadDetailQueryOptions,
  territoriesQueryOptions,
  useInvalidateLead,
  useLead,
  type Lead,
} from "@/hooks/use-leads";
import {
  ACTIVITY_LABEL,
  COLLAB_ROLES,
  LOST_REASONS,
  TRANSFER_REASONS,
  formatMoney,
  isTaskOverdue,
  leadCode,
  statusMeta,
  errMsg,
} from "@/lib/crm";
import { cn } from "@/lib/utils";
import { securedMoney } from "@/lib/secured-money";
import {
  ErrorState,
  KV,
  Loading,
  PriorityBadge,
  Section,
  StatusBadge,
  TimeAgo,
  fmtDate,
} from "./common";
import { ActivityDialog, CollaboratorDialog, OwnershipDialog, StatusDialog } from "./lead-actions";
import { LeadFormDialog } from "./lead-form";
import { TaskDialog, type Task } from "./task-dialog";

const customerSections = [
  ["business", "Overview"],
  ["sales", "Sales"],
  ["deliveries", "Supplies"],
  ["visits", "Achievements"],
  ["overview", "Company"],
  ["locations", "Locations"],
  ["project", "Project"],
  ["tasks", "Tasks"],
  ["files", "Files"],
  ["pictures", "Pictures"],
  ["messages", "Communications"],
  ["history", "History"],
] as const;

function DeferredCustomerSection({ children }: { children: React.ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (loaded || !anchor.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLoaded(true);
          observer.disconnect();
        }
      },
      { rootMargin: "220px" },
    );
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [loaded]);
  return (
    <div ref={anchor} className="min-h-12">
      {loaded ? (
        children
      ) : (
        <p className="text-sm text-muted-foreground">Communications load as you scroll.</p>
      )}
    </div>
  );
}

export function LeadDetail({
  leadId,
  compact,
  onClose,
  onShowOnMap,
  onLocateCustomer,
}: {
  leadId: string;
  compact?: boolean;
  onClose?: () => void;
  onShowOnMap?: (l: Lead) => void;
  onLocateCustomer?: (lat: number, lng: number) => void;
}) {
  const { data, isLoading, error } = useLead(leadId);
  if (isLoading) return <Loading />;
  if (error)
    return (
      <div className="p-4">
        <ErrorState error={error} />
      </div>
    );
  if (!data?.lead)
    return (
      <div className="p-6 text-sm text-muted-foreground">
        This lead doesn't exist or you don't have access to it.
      </div>
    );
  return (
    <LeadDetailInner
      lead={data.lead}
      access={data.access}
      compact={compact}
      onClose={onClose}
      onShowOnMap={onShowOnMap}
      onLocateCustomer={onLocateCustomer}
    />
  );
}

function LeadDetailInner({
  lead,
  access,
  compact,
  onClose,
  onShowOnMap,
  onLocateCustomer,
}: {
  lead: Lead;
  access: string | null;
  compact?: boolean | undefined;
  onClose?: (() => void) | undefined;
  onShowOnMap?: ((l: Lead) => void) | undefined;
  onLocateCustomer?: ((lat: number, lng: number) => void) | undefined;
}) {
  const me = useMe();
  const people = usePeopleMap();
  const teams = useTeamsMap();
  const navigate = useNavigate();
  const invalidate = useInvalidateLead();
  const detail = useQuery(leadDetailQueryOptions(lead.id));
  const logos = useCustomerLogos([lead.id]);
  const commEvents = useQuery(leadCommEventsOptions(lead.id));
  const activities = detail.data?.activities;
  const messageEvents = commEvents.data;
  const timeline = useMemo(() => {
    type Activity = NonNullable<typeof activities>[number];
    type CommEvent = NonNullable<typeof messageEvents>[number];
    const items: (
      { kind: "activity"; at: string; a: Activity } | { kind: "comm"; at: string; m: CommEvent }
    )[] = [
      ...(activities ?? []).map((a) => ({ kind: "activity" as const, at: a.occurred_at, a })),
      ...(messageEvents ?? []).map((m) => ({
        kind: "comm" as const,
        at: m.provider_timestamp ?? m.created_at,
        m,
      })),
    ];
    return items.sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  }, [activities, messageEvents]);
  const { data: territories = [] } = useQuery(territoriesQueryOptions);
  const [dlg, setDlg] = useState<LeadAction | null>(null);
  const [editTask, setEditTask] = useState<Task | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sectionNav = useRef<HTMLElement>(null);
  const [currentSection, setCurrentSection] = useState("business");
  function scrollToSection(id: string) {
    const root = scrollRef.current;
    const section = root?.querySelector<HTMLElement>(`#${id}`);
    if (!root || !section) return;
    root.scrollTo({
      top:
        root.scrollTop +
        section.getBoundingClientRect().top -
        root.getBoundingClientRect().top -
        12,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const update = () => {
      const entries = [...root.querySelectorAll<HTMLElement>("[data-customer-section]")];
      const top = root.getBoundingClientRect().top + 95;
      let active = entries[0];
      for (const entry of entries) {
        if (entry.getBoundingClientRect().top > top) break;
        active = entry;
      }
      if (root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 4)
        active = entries.at(-1);
      if (active) setCurrentSection(active.id);
    };
    root.addEventListener("scroll", update, { passive: true });
    return () => root.removeEventListener("scroll", update);
  }, [lead.id]);
  useEffect(() => {
    const nav = sectionNav.current;
    const item = nav?.querySelector<HTMLElement>('[aria-current="location"]');
    if (nav && item)
      nav.scrollLeft +=
        item.getBoundingClientRect().left -
        nav.getBoundingClientRect().left -
        (nav.clientWidth - item.clientWidth) / 2;
  }, [currentSection]);
  const isMgr = access === "admin" || access === "manager";
  const canEdit = ["admin", "manager", "owner", "creator", "editor"].includes(access ?? "");
  const canContribute = canEdit || access === "contributor";
  const canCollab = isMgr || access === "owner";
  const territory = territories.find((t) => t.id === lead.territory_id);
  const owner = lead.owner_id ? people.get(lead.owner_id) : null;
  const pending = detail.data?.transfers.find((t) => t.status === "pending");
  const canReview =
    pending &&
    (me.isAdmin || (!pending.is_cross_team && me.managedTeamIds.includes(lead.team_id ?? "")));

  async function review(approve: boolean) {
    if (!pending) return;
    const { error } = await supabase.rpc("review_lead_transfer", {
      _request_id: pending.id,
      _approve: approve,
    });
    if (error) return void toast.error(error.message);
    toast.success(approve ? "Transfer approved" : "Transfer rejected");
    invalidate(lead.id);
  }
  async function cancelRequest() {
    if (!pending) return;
    const { error } = await supabase.rpc("cancel_lead_transfer", { _request_id: pending.id });
    if (error) return void toast.error(error.message);
    invalidate(lead.id);
  }
  async function removeCollab(userId: string) {
    const { error } = await supabase.rpc("remove_lead_collaborator", {
      _lead_id: lead.id,
      _user_id: userId,
    });
    if (error) return void toast.error(error.message);
    toast.success("Collaborator removed");
    invalidate(lead.id);
  }
  async function del() {
    const { error } = await supabase.rpc("soft_delete_lead", { _lead_id: lead.id });
    if (error) return void toast.error(errMsg(error));
    toast.success("Lead deleted");
    invalidate(lead.id);
    setDlg(null);
    onClose?.();
    if (!compact) navigate({ to: "/leads" });
  }
  async function setTaskStatus(t: Task, status: Task["status"]) {
    const { error } = await supabase.from("tasks").update({ status }).eq("id", t.id);
    if (error) return void toast.error(error.message);
    invalidate(lead.id);
  }

  const tasks = detail.data?.tasks ?? [];

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      {!!detail.data?.failedSections.length && (
        <p role="status" className="border-b px-4 py-2 text-sm text-destructive">
          Could not load {detail.data.failedSections.join(", ")}.{" "}
          <button type="button" className="underline" onClick={() => void detail.refetch()}>
            Retry
          </button>
        </p>
      )}
      <header className="shrink-0 border-b px-3 py-2 sm:px-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
              {leadCode(lead.lead_number)}{" "}
              {access && (
                <Badge variant="outline" className="h-4 px-1.5 font-sans text-[10px] capitalize">
                  {access}
                </Badge>
              )}
            </div>
            <div className="mt-1">
              <LeadHeading
                showCategory
                lead={lead}
                as={compact ? "h2" : "h1"}
                logo={logos.data?.[lead.id] ?? null}
              />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {compact && (
              <Button variant="ghost" size="icon" asChild aria-label="Open full page">
                <Link to="/leads/$leadId" params={{ leadId: lead.id }}>
                  <ExternalLink />
                </Link>
              </Button>
            )}
            {onClose && (
              <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close panel">
                <X />
              </Button>
            )}
          </div>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <button
            onClick={() => canEdit && setDlg("status")}
            disabled={!canEdit}
            className="group inline-flex items-center gap-1"
          >
            <StatusBadge status={lead.status} />
            {canEdit && (
              <ChevronDown className="size-3 text-muted-foreground group-hover:text-foreground" />
            )}
          </button>
          <PriorityBadge priority={lead.priority} />
          {lead.status === "lost" && lead.lost_reason && (
            <span className="text-xs text-muted-foreground">
              · {LOST_REASONS.find((r) => r.value === lead.lost_reason)?.label}
            </span>
          )}
          <LeadActionsMenu
            lead={lead}
            canEdit={canEdit}
            canContribute={canContribute}
            canCollab={canCollab}
            manager={isMgr}
            pending={!!pending}
            onShowOnMap={onShowOnMap}
            onAction={(action) => {
              if (action === "task") setEditTask(null);
              setDlg(action);
            }}
          />
        </div>
      </header>

      <nav
        ref={sectionNav}
        aria-label="Customer sections"
        className="flex shrink-0 gap-1 overflow-x-auto border-b bg-card px-2 py-1.5 [scrollbar-width:thin]"
      >
        {customerSections.map(([id, title]) => (
          <Button
            key={id}
            variant={currentSection === id ? "secondary" : "ghost"}
            aria-current={currentSection === id ? "location" : undefined}
            className="shrink-0"
            size="sm"
            onClick={() => scrollToSection(id)}
          >
            {title}
          </Button>
        ))}
      </nav>
      <div
        ref={scrollRef}
        data-testid="lead-detail-scroll"
        className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-3 sm:p-4"
      >
        {pending && (
          <div className="mb-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">
            <p className="font-medium">
              Transfer pending{" "}
              {pending.is_cross_team && (
                <Badge variant="outline" className="ml-1">
                  Cross-team
                </Badge>
              )}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              To {personName(people.get(pending.to_owner_id))} ·{" "}
              {TRANSFER_REASONS.find((r) => r.value === pending.reason)?.label}
              {pending.notes ? ` · ${pending.notes}` : ""} · requested by{" "}
              {personName(people.get(pending.requested_by ?? ""))}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {canReview && (
                <Button size="sm" onClick={() => review(true)}>
                  Approve
                </Button>
              )}
              {canReview && (
                <Button size="sm" variant="outline" onClick={() => review(false)}>
                  Reject
                </Button>
              )}
              {pending.requested_by === me.id && (
                <Button size="sm" variant="ghost" onClick={cancelRequest}>
                  Cancel request
                </Button>
              )}
            </div>
          </div>
        )}
        <section
          data-customer-section
          id="business"
          aria-labelledby="business-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="business-title" className="text-base font-semibold">
            Business overview
          </h2>
          <CustomerBusiness
            leadId={lead.id}
            projectValue={lead.estimated_value}
            section="overview"
            canAddSale={canContribute}
          />
        </section>
        <section
          data-customer-section
          id="sales"
          aria-labelledby="sales-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="sales-title" className="text-base font-semibold">
            Sales
          </h2>
          <CustomerBusiness
            leadId={lead.id}
            projectValue={lead.estimated_value}
            section="sales"
            canAddSale={canContribute}
          />
        </section>
        <section
          data-customer-section
          id="deliveries"
          aria-labelledby="deliveries-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="deliveries-title" className="text-base font-semibold">
            Supplied Products & Deliveries
          </h2>
          <CustomerSupplies
            leadId={lead.id}
            name={lead.company_name?.trim() || lead.name}
            canContribute={canContribute}
          />
        </section>
        <section
          data-customer-section
          id="visits"
          aria-labelledby="visits-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="visits-title" className="text-base font-semibold">
            Achievements
          </h2>
          <CustomerAchievements
            leadId={lead.id}
            canContribute={canContribute}
            canEdit={canEdit}
            openFiles={() => scrollToSection("files")}
          />
        </section>
        <section
          data-customer-section
          id="overview"
          aria-labelledby="overview-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="overview-title" className="text-base font-semibold">
            Company and contact information
          </h2>
          <Section title="Contact">
            <dl>
              <KV label="Contact person">{lead.contact_person || "—"}</KV>
              <KV label="Phone">
                {lead.phone ? (
                  <a
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                    href={`tel:${lead.phone}`}
                  >
                    <Phone className="size-3" />
                    {lead.phone}
                  </a>
                ) : (
                  "—"
                )}
              </KV>
              <KV label="Email">
                {lead.email ? (
                  <a
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                    href={`mailto:${lead.email}`}
                  >
                    <Mail className="size-3" />
                    {lead.email}
                  </a>
                ) : (
                  "—"
                )}
              </KV>
              <KV label="Source">{lead.source || "—"}</KV>
              <KV label="Lead date">{fmtDate(lead.lead_date)}</KV>
              <KV label="Next follow-up">{fmtDate(lead.next_follow_up_at, true)}</KV>
            </dl>
            {lead.description && (
              <p className="whitespace-pre-wrap rounded-lg bg-muted p-3 text-sm">
                {lead.description}
              </p>
            )}
          </Section>
          <Section title="Ownership">
            <dl>
              <KV label="Assigned to">
                {owner ? (
                  <PersonIdentity person={owner} />
                ) : (
                  <span className="text-warning">Not assigned yet</span>
                )}
              </KV>
              <KV label="Primary owner">
                {owner ? (
                  <PersonIdentity person={owner} />
                ) : (
                  <span className="text-warning">Unassigned</span>
                )}
              </KV>
              <KV label="Owning team">{teams.get(lead.team_id ?? "")?.name ?? "—"}</KV>
              <KV label="Created by">
                {personName(people.get(lead.created_by ?? ""))} · {fmtDate(lead.created_at)}
              </KV>
              <KV label="Assigned by">
                {lead.assigned_by
                  ? `${personName(people.get(lead.assigned_by))} · ${fmtDate(lead.assigned_at)}`
                  : "—"}
              </KV>
            </dl>
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Users className="size-3.5" /> Collaborators
                </span>
                {canCollab && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7"
                    onClick={() => setDlg("collab")}
                  >
                    <UserPlus /> Add
                  </Button>
                )}
              </div>
              {(detail.data?.collaborators ?? []).length === 0 && (
                <p className="text-sm text-muted-foreground">No collaborators.</p>
              )}
              {(detail.data?.collaborators ?? []).map((c) => (
                <div
                  key={c.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm"
                >
                  <span>
                    {personName(people.get(c.user_id))}{" "}
                    <span className="text-xs text-muted-foreground">
                      · {COLLAB_ROLES.find((r) => r.value === c.role)?.label}
                    </span>
                  </span>
                  {(canCollab || c.user_id === me.id) && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      onClick={() => removeCollab(c.user_id)}
                      aria-label="Remove collaborator"
                    >
                      <X />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Section>
          <Section title="Location">
            <dl>
              <KV label="Address">{lead.address || "—"}</KV>
              <KV label="Coordinates">
                {lead.latitude != null ? (
                  <span className="font-mono text-xs">
                    {lead.latitude.toFixed(5)}, {lead.longitude?.toFixed(5)}
                  </span>
                ) : (
                  <span className="text-warning">Not mapped</span>
                )}
              </KV>
              <KV label="Territory">
                {territory ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-sm" style={{ background: territory.color }} />
                    {territory.name}
                  </span>
                ) : (
                  "—"
                )}
              </KV>
            </dl>
          </Section>
        </section>
        <section
          data-customer-section
          id="locations"
          aria-labelledby="locations-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="locations-title" className="text-base font-semibold">
            Customer locations
          </h2>
          <CustomerLocations leadId={lead.id} canEdit={canEdit} onLocate={onLocateCustomer} />
        </section>
        <section
          data-customer-section
          id="project"
          aria-labelledby="project-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="project-title" className="text-base font-semibold">
            Project information
          </h2>{" "}
          {(lead.project_type ||
            lead.estimated_value != null ||
            lead.boq_status ||
            lead.boq_notes) && (
            <Section title="Project">
              <dl>
                <KV label="Project type">{lead.project_type || "—"}</KV>
                <KV label="Estimated value">{formatMoney(lead.estimated_value)}</KV>
                <KV label="BOQ status">{lead.boq_status || "—"}</KV>
                {lead.boq_notes && <KV label="BOQ notes">{lead.boq_notes}</KV>}
              </dl>
            </Section>
          )}
          <details className="group mb-3 rounded-md border px-2.5">
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 text-xs font-medium [&::-webkit-details-marker]:hidden">
              Project progress and lock-in
              <span className="ml-auto text-muted-foreground">
                {lead.progress}%
                {lead.locked_in_value != null
                  ? ` · ${securedMoney(lead.secured_value_text)} locked in`
                  : ""}
              </span>
              <ChevronDown className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <div className="pb-2">
              <LeadProgress lead={lead} editable={canEdit} details />
              <LeadLockIn lead={lead} editable={canEdit} manager={isMgr} />
            </div>
          </details>
          <CustomerBusiness
            leadId={lead.id}
            projectValue={lead.estimated_value}
            section="project"
          />
        </section>
        <section
          data-customer-section
          id="tasks"
          aria-labelledby="tasks-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="tasks-title" className="text-base font-semibold">
            Tasks and follow-ups
          </h2>
          {canContribute && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditTask(null);
                setDlg("task");
              }}
            >
              <CalendarPlus /> Schedule follow-up
            </Button>
          )}
          {(["open", "done"] as const).map((group) => {
            const list = tasks.filter((t) =>
              group === "open"
                ? t.status === "pending" || t.status === "in_progress"
                : t.status === "completed" || t.status === "cancelled",
            );
            if (list.length === 0) return null;
            return (
              <div key={group} className="space-y-1.5 pt-2">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  {group === "open" ? "Upcoming" : "Completed & cancelled"}
                </p>
                {list.map((t) => {
                  const overdue = isTaskOverdue(t);
                  return (
                    <div
                      key={t.id}
                      className={cn(
                        "flex items-start gap-2 rounded-lg border p-2.5 text-sm",
                        overdue && "border-destructive/40 bg-destructive/5",
                      )}
                    >
                      <button
                        className="mt-0.5 text-muted-foreground hover:text-success disabled:opacity-50"
                        disabled={t.status === "completed" || t.status === "cancelled"}
                        onClick={() => setTaskStatus(t, "completed")}
                        aria-label="Mark complete"
                      >
                        {t.status === "completed" ? (
                          <CheckCircle2 className="size-4 text-success" />
                        ) : (
                          <Circle className="size-4" />
                        )}
                      </button>
                      <button
                        className="min-w-0 flex-1 text-left"
                        onClick={() => {
                          setEditTask(t);
                          setDlg("task");
                        }}
                      >
                        <p
                          className={cn(
                            "font-medium",
                            t.status === "cancelled" && "line-through text-muted-foreground",
                          )}
                        >
                          {t.title}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {personName(people.get(t.assigned_to ?? ""))} ·{" "}
                          {t.due_at ? fmtDate(t.due_at, true) : "No due date"}
                          {overdue && (
                            <span className="ml-1 font-medium text-destructive">· Overdue</span>
                          )}
                          {t.kind !== "manual" && (
                            <span className="ml-1">
                              · {t.kind === "site_visit" ? "Site visit" : "On-hold reminder"}
                            </span>
                          )}
                        </p>
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
          {tasks.length === 0 && (
            <p className="pt-2 text-sm text-muted-foreground">No tasks for this lead.</p>
          )}
        </section>
        <section
          data-customer-section
          id="files"
          aria-labelledby="files-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="files-title" className="text-base font-semibold">
            Files
          </h2>
          <LeadFileManager
            key={lead.id}
            leadId={lead.id}
            leadLabel={lead.company_name?.trim() || lead.name}
            canEdit={canEdit}
          />
        </section>
        <section
          data-customer-section
          id="pictures"
          aria-labelledby="pictures-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="pictures-title" className="text-base font-semibold">
            Pictures
          </h2>
          <AssetWorkspace category="picture" leadId={lead.id} />
        </section>
        <section
          data-customer-section
          id="messages"
          aria-labelledby="messages-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="messages-title" className="text-base font-semibold">
            Communications
          </h2>
          <DeferredCustomerSection>
            <LeadCommunications key={lead.id} lead={lead} canEdit={canEdit} />
          </DeferredCustomerSection>
        </section>
        <section
          data-customer-section
          id="history"
          aria-labelledby="history-title"
          className="min-w-0 space-y-3 border-b pb-5"
        >
          <h2 id="history-title" className="text-base font-semibold">
            Activity history
          </h2>
          {detail.isLoading ? (
            <Loading />
          ) : (
            <ol className="relative space-y-4 border-l pl-5">
              {timeline.map((entry) =>
                entry.kind === "comm" ? (
                  <li
                    key={`comm-${entry.m.id}`}
                    className="relative"
                    data-testid="timeline-communication"
                  >
                    <span className="absolute -left-[26px] top-1 size-3 rounded-full border-2 border-card bg-accent-foreground" />
                    <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                      <Link
                        to="/communications"
                        search={{ c: entry.m.conversation_id }}
                        className="font-semibold text-foreground underline-offset-2 hover:underline"
                      >
                        {entry.m.comm_conversations.channel === "whatsapp" ? "WhatsApp" : "Email"}{" "}
                        {entry.m.direction === "inbound" ? "received" : "sent"}
                      </Link>
                      <span>
                        {entry.m.direction === "outbound" && entry.m.sender_id
                          ? personName(people.get(entry.m.sender_id))
                          : (entry.m.comm_conversations.contact_name ??
                            entry.m.comm_conversations.contact_address)}
                      </span>
                      <span>· {fmtDate(entry.at, true)}</span>
                    </div>
                    <p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-sm">
                      {entry.m.subject ? `${entry.m.subject} — ` : ""}
                      {entry.m.body || `[${entry.m.kind}]`}
                    </p>
                  </li>
                ) : (
                  (() => {
                    const a = entry.a;
                    return (
                      <li key={a.id} className="relative">
                        <span
                          className={cn(
                            "absolute -left-[26px] top-1 size-3 rounded-full border-2 border-card",
                            [
                              "lead_assignment",
                              "lead_transfer",
                              "status_change",
                              "collaborator_change",
                              "lead_created",
                            ].includes(a.type)
                              ? "bg-muted-foreground"
                              : "bg-primary",
                          )}
                        />
                        <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                          <span className="font-semibold text-foreground">
                            {ACTIVITY_LABEL[a.type]}
                          </span>
                          <span>{personName(people.get(a.user_id ?? ""))}</span>
                          <span>· {fmtDate(a.occurred_at, true)}</span>
                        </div>
                        <p className="mt-0.5 whitespace-pre-wrap text-sm">{a.description}</p>
                      </li>
                    );
                  })()
                ),
              )}
              {timeline.length === 0 && (
                <p className="text-sm text-muted-foreground">No activity yet.</p>
              )}
            </ol>
          )}

          <Section title="Ownership history">
            {(detail.data?.assignments ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">Never assigned.</p>
            )}
            {(detail.data?.assignments ?? []).map((a) => (
              <div key={a.id} className="rounded-lg border p-2.5 text-sm">
                <p>
                  <span className="font-medium capitalize">{a.kind.replace(/_/g, " ")}</span>:{" "}
                  {a.previous_owner_id ? personName(people.get(a.previous_owner_id)) : "Unassigned"}{" "}
                  →{" "}
                  <span className="font-medium">
                    {personName(people.get(a.new_owner_id ?? ""))}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground">
                  by {personName(people.get(a.assigned_by ?? ""))} · {fmtDate(a.created_at, true)}
                  {a.reason && ` · ${TRANSFER_REASONS.find((r) => r.value === a.reason)?.label}`}
                  {a.previous_team_id !== a.new_team_id &&
                    ` · team ${teams.get(a.previous_team_id ?? "")?.name ?? "—"} → ${teams.get(a.new_team_id ?? "")?.name ?? "—"}`}
                </p>
                {a.notes && <p className="mt-1 text-xs">{a.notes}</p>}
              </div>
            ))}
          </Section>
          <Section title="Transfer requests">
            {(detail.data?.transfers ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">None.</p>
            )}
            {(detail.data?.transfers ?? []).map((t) => (
              <div
                key={t.id}
                className="flex flex-col gap-2 rounded-lg border p-2.5 text-sm sm:flex-row sm:justify-between"
              >
                <span>
                  To {personName(people.get(t.to_owner_id))}{" "}
                  {t.is_cross_team && <Badge variant="outline">Cross-team</Badge>}
                </span>
                <span className="text-xs capitalize text-muted-foreground">
                  {t.status} · <TimeAgo date={t.created_at} />
                </span>
              </div>
            ))}
          </Section>
          <Section title="Status history">
            {(detail.data?.statusHistory ?? []).map((h) => (
              <div
                key={h.id}
                className="flex flex-col gap-1 py-1 text-sm sm:flex-row sm:justify-between"
              >
                <span className="flex flex-wrap items-center gap-1.5">
                  {h.from_status ? (
                    <StatusBadge status={h.from_status} />
                  ) : (
                    <span className="text-muted-foreground">Created</span>
                  )}{" "}
                  → <StatusBadge status={h.to_status} />
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {personName(people.get(h.changed_by ?? ""))} · {fmtDate(h.created_at)}
                </span>
              </div>
            ))}
          </Section>
        </section>
      </div>

      <LeadFormDialog open={dlg === "edit"} onOpenChange={(o) => !o && setDlg(null)} lead={lead} />
      <StatusDialog
        open={dlg === "status"}
        onOpenChange={(o) => !o && setDlg(null)}
        lead={lead}
        canReopen={isMgr}
      />
      <OwnershipDialog
        open={dlg === "assign"}
        onOpenChange={(o) => !o && setDlg(null)}
        lead={lead}
        mode="direct"
      />
      <OwnershipDialog
        open={dlg === "request"}
        onOpenChange={(o) => !o && setDlg(null)}
        lead={lead}
        mode="request"
      />
      <CollaboratorDialog
        open={dlg === "collab"}
        onOpenChange={(o) => !o && setDlg(null)}
        lead={lead}
        existing={(detail.data?.collaborators ?? []).map((c) => c.user_id)}
      />
      <ActivityDialog
        open={dlg === "activity"}
        onOpenChange={(o) => !o && setDlg(null)}
        lead={lead}
      />
      <TaskDialog
        open={dlg === "task"}
        onOpenChange={(o) => {
          if (!o) {
            setDlg(null);
            setEditTask(null);
          }
        }}
        task={editTask}
        leadId={lead.id}
        leadTeamId={lead.team_id}
      />
      <AlertDialog open={dlg === "delete"} onOpenChange={(o) => !o && setDlg(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this lead?</AlertDialogTitle>
            <AlertDialogDescription>
              The lead is hidden from everyone and its open tasks are cancelled. History stays in
              the audit log.
              {lead.locked_in_value != null &&
                " Deleting this lead removes its locked-in value from the secured business total."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={del}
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
