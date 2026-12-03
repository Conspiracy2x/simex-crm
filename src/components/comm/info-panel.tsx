import type { ConversationMetadata } from "@/lib/comm/managed";
import { LeadHeading } from "@/components/crm/lead-heading";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CalendarPlus,
  ExternalLink,
  Link2,
  Link2Off,
  Loader2,
  Search,
  UserPlus,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe } from "@/hooks/use-me";
import { TargetControls } from "./workspace-management";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { errMsg, leadCode, type Tables } from "@/lib/crm";
import {
  contactLabel,
  messagesOptions,
  type CommAccount,
  type Conversation,
} from "@/lib/comm/data";
import { KV, Section, StatusBadge, TimeAgo } from "@/components/crm/common";
import { LeadFormDialog } from "@/components/crm/lead-form";
import { TaskDialog } from "@/components/crm/task-dialog";
import { AttachmentChip } from "./parts";
import { ConversationNotes } from "./notes";

type LeadLite = Pick<
  Tables<"leads">,
  | "id"
  | "name"
  | "company_name"
  | "phone"
  | "email"
  | "status"
  | "owner_id"
  | "lead_number"
  | "team_id"
>;
const LEAD_COLS = "id, name, company_name, phone, email, status, owner_id, lead_number, team_id";

function useLinkLead() {
  const qc = useQueryClient();
  return async (conversationId: string, leadId: string | null) => {
    const { error } = await supabase.rpc("comm_link_lead", {
      _conversation: conversationId,
      _lead: leadId as string,
    });
    if (error) throw error;
    await qc.invalidateQueries({ queryKey: ["comm"] });
  };
}

export function InfoPanel({
  conversation,
  account,
  metadata,
}: {
  conversation: Conversation;
  account: CommAccount | undefined;
  metadata: ConversationMetadata | undefined;
}) {
  const me = useMe();
  const people = usePeopleMap();
  const qc = useQueryClient();
  const link = useLinkLead();
  const [taskOpen, setTaskOpen] = useState(false);
  const [leadOpen, setLeadOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const isWa = conversation.channel === "whatsapp";
  const canManage =
    me.isOwner && conversation.channel === "email" && metadata?.emailScope === "company";
  const canLink = isWa
    ? me.isOwner || (account?.owner_id === me.id && !conversation.lead_id)
    : canManage;
  const canCreateFollowUp =
    !!conversation.lead_id && (isWa || metadata?.canCreateFollowUp === true);

  const lead = useQuery({
    queryKey: ["comm", "lead-card", conversation.lead_id],
    enabled: !!conversation.lead_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select(LEAD_COLS)
        .eq("id", conversation.lead_id!)
        .maybeSingle();
      if (error) throw error;
      return data as LeadLite | null;
    },
  });
  const matches = useQuery({
    queryKey: ["comm", "lead-matches", conversation.id],
    enabled: canLink && !conversation.lead_id && conversation.lead_match === "multiple",
    queryFn: async () => {
      let q = supabase.from("leads").select(LEAD_COLS).is("deleted_at", null).limit(10);
      q =
        conversation.channel === "whatsapp"
          ? q.like("phone_normalized", `%${conversation.contact_address.slice(-10)}`)
          : q.ilike("email", conversation.contact_address);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as LeadLite[];
    },
  });
  const tasks = useQuery({
    queryKey: ["comm", "lead-tasks", conversation.lead_id],
    enabled: !!conversation.lead_id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tasks")
        .select("id, title, due_at, status")
        .eq("lead_id", conversation.lead_id!)
        .in("status", ["pending", "in_progress"])
        .order("due_at", { ascending: true, nullsFirst: false })
        .limit(5);
      if (error) throw error;
      return data ?? [];
    },
  });
  const msgs = useInfiniteQuery(messagesOptions(conversation.id));
  const files = (msgs.data?.pages ?? []).flatMap((page) =>
    page.rows.flatMap((m) => m.comm_attachments),
  );

  async function doLink(id: string | null) {
    setBusy(true);
    try {
      await link(conversation.id, id);
      toast.success(id ? "Conversation linked to the lead" : "Lead link removed");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-6 p-4" data-testid="comm-info">
      <Section title="Contact">
        <dl>
          <KV label="Name">{contactLabel(conversation)}</KV>
          <KV label={isWa ? "WhatsApp" : "Email"}>
            {isWa ? `+${conversation.contact_address}` : conversation.contact_address}
          </KV>
          <KV label="Account">{account ? `${account.display_name}` : "—"}</KV>
          <KV label="Last message">
            <TimeAgo date={conversation.last_message_at} />
          </KV>
        </dl>
      </Section>

      <Section title="Lead">
        {conversation.lead_id ? (
          lead.isLoading ? (
            <Loader2 className="size-4 animate-spin" />
          ) : lead.data ? (
            <div className="space-y-2 rounded-lg border p-3">
              <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                <div className="min-w-0">
                  <LeadHeading lead={lead.data} />
                  <div className="text-xs text-muted-foreground">
                    {leadCode(lead.data.lead_number)}
                  </div>
                </div>
                <StatusBadge status={lead.data.status} />
              </div>
              <div className="text-xs text-muted-foreground">
                Owner: {personName(people.get(lead.data.owner_id ?? ""))}
              </div>
              <p className="text-xs text-muted-foreground">
                {conversation.lead_match === "auto"
                  ? "Matched automatically by contact details."
                  : "Linked by a team member."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link to="/leads/$leadId" params={{ leadId: lead.data.id }}>
                    <ExternalLink /> Open lead
                  </Link>
                </Button>
                {canManage && (
                  <Button size="sm" variant="ghost" onClick={() => doLink(null)} disabled={busy}>
                    <Link2Off /> Unlink
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Linked to a lead you can't open.</p>
          )
        ) : canLink ? (
          <div className="space-y-3">
            {conversation.lead_match === "multiple" && (
              <div className="space-y-2">
                <p className="text-sm">Several leads share this contact. Pick the right one:</p>
                {(matches.data ?? []).map((l) => (
                  <LeadOption key={l.id} lead={l} onPick={() => doLink(l.id)} disabled={busy} />
                ))}
              </div>
            )}
            <LeadSearch onPick={(id) => doLink(id)} disabled={busy} />
            <Button
              size="sm"
              variant="outline"
              className="w-full"
              onClick={() => setLeadOpen(true)}
            >
              <UserPlus /> Create lead from this contact
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No lead linked.</p>
        )}
      </Section>

      {canManage && (
        <Section title="Conversation controls">
          <TargetControls kind="conversation" target={conversation.id} />
        </Section>
      )}

      <ConversationNotes conversationId={conversation.id} canWrite={metadata?.canReply === true} />

      <Section
        title="Follow-up tasks"
        actions={
          canCreateFollowUp ? (
            <Button size="sm" variant="ghost" onClick={() => setTaskOpen(true)}>
              <CalendarPlus /> New
            </Button>
          ) : null
        }
      >
        {!conversation.lead_id ? (
          <p className="text-sm text-muted-foreground">Link a lead to plan follow-up tasks.</p>
        ) : (tasks.data ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No open tasks for this lead.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {tasks.data!.map((t) => (
              <li key={t.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <span className="truncate">{t.title}</span>
                <span className="text-xs text-muted-foreground">
                  <TimeAgo date={t.due_at} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Files in this conversation">
        {files.length === 0 ? (
          <p className="text-sm text-muted-foreground">No attachments yet.</p>
        ) : (
          <div className="grid gap-1.5">
            {files.map((a) => (
              <AttachmentChip key={a.id} a={a} />
            ))}
          </div>
        )}
      </Section>

      <TaskDialog
        open={canCreateFollowUp && taskOpen}
        onOpenChange={setTaskOpen}
        leadId={conversation.lead_id}
        leadTeamId={lead.data?.team_id ?? null}
        defaultTitle={`Follow up with ${contactLabel(conversation)}`}
        defaultDescription={`From ${isWa ? "WhatsApp" : "email"} conversation${conversation.subject ? `: ${conversation.subject}` : ""}`}
      />
      <LeadFormDialog
        open={canLink && leadOpen}
        onOpenChange={setLeadOpen}
        initialValues={{
          name: conversation.contact_name ?? "",
          ...(isWa
            ? { phone: `+${conversation.contact_address}` }
            : { email: conversation.contact_address }),
        }}
        onSaved={(id) => void doLink(id)}
      />
    </div>
  );
}

function LeadOption({
  lead,
  onPick,
  disabled,
}: {
  lead: LeadLite;
  onPick: () => void;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onPick}
      className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-60"
    >
      <span className="min-w-0">
        <LeadHeading lead={lead} />
        <span className="block truncate text-xs text-muted-foreground">
          {leadCode(lead.lead_number)} {lead.phone ?? lead.email ?? ""}
        </span>
      </span>
      <Link2 className="size-4 text-muted-foreground" />
    </button>
  );
}

function LeadSearch({ onPick, disabled }: { onPick: (id: string) => void; disabled: boolean }) {
  const [text, setText] = useState("");
  const term = text.replace(/[,()%*\\]/g, " ").trim();
  const results = useQuery({
    queryKey: ["comm", "lead-search", term],
    enabled: term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("leads")
        .select(LEAD_COLS)
        .is("deleted_at", null)
        .or(
          `name.ilike.%${term}%,company_name.ilike.%${term}%,phone.ilike.%${term}%,email.ilike.%${term}%`,
        )
        .limit(8);
      if (error) throw error;
      return (data ?? []) as LeadLite[];
    },
  });
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Find a lead to link"
          placeholder="Find a lead to link…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="pl-8"
        />
      </div>
      {term.length >= 2 &&
        (results.data ?? []).map((l) => (
          <LeadOption key={l.id} lead={l} onPick={() => onPick(l.id)} disabled={disabled} />
        ))}
      {term.length >= 2 && results.data?.length === 0 && (
        <p className="text-xs text-muted-foreground">No matching leads you can see.</p>
      )}
    </div>
  );
}
