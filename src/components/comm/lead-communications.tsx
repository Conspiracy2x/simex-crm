import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail, MessageCircle, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { supabase } from "@/integrations/supabase/client";
import type { Lead } from "@/hooks/use-leads";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { errMsg } from "@/lib/crm";
import { commAccountsOptions, workspaceAccessOptions } from "@/lib/comm/data";
import { workspaceRpc, type CommChannel, type LeadContact } from "@/lib/comm/managed";
import { ErrorState, Loading, fmtDate } from "@/components/crm/common";
import { ChannelIcon } from "./parts";
import { NewConversationDialog } from "./new-conversation";

type TimelineMessage = {
  id: string;
  conversation_id: string;
  direction: "inbound" | "outbound";
  from_address: string | null;
  sender_id: string | null;
  sender_display_name?: string | null;
  body: string;
  subject: string | null;
  created_at: string;
  provider_timestamp: string | null;
  comm_conversations: { channel: CommChannel };
};

const pageSize = 50;
const contactKey = (id: string) => ["comm", "lead-contacts", id] as const;

/** Account and sender metadata is loaded only after RLS permits the lead's conversation. */
export function LeadCommunications({ lead, canEdit }: { lead: Lead; canEdit: boolean }) {
  const people = usePeopleMap();
  const access = useQuery(workspaceAccessOptions);
  const enabled = !!access.data;
  const { data: accounts = [] } = useQuery({ ...commAccountsOptions, enabled });
  const [channel, setChannel] = useState<"all" | CommChannel>("all");
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState(false);
  const [preset, setPreset] = useState<{ channel: CommChannel; contact: string } | null>(null);
  const contacts = useQuery({
    queryKey: contactKey(lead.id),
    enabled,
    queryFn: async () => {
      const { data, error } = await workspaceRpc(supabase, "comm_lead_contacts", {
        _lead: lead.id,
      });
      if (error) throw error;
      return data ?? [];
    },
  });
  const timeline = useQuery({
    queryKey: ["comm", "lead-timeline", lead.id, channel, page],
    enabled,
    queryFn: async () => {
      let query = supabase
        .from("comm_messages")
        .select("*, comm_conversations!inner(lead_id, channel)")
        .eq("comm_conversations.lead_id", lead.id);
      if (channel !== "all") query = query.eq("comm_conversations.channel", channel);
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(page * pageSize, (page + 1) * pageSize);
      if (error) throw error;
      const rows = (data ?? []).slice(0, pageSize) as TimelineMessage[];
      const ids = [...new Set(rows.map((row) => row.conversation_id))];
      const metadata = ids.length
        ? await workspaceRpc(supabase, "comm_inbox_metadata", { _ids: ids })
        : { data: {}, error: null };
      if (metadata.error) throw metadata.error;
      return {
        rows: rows.filter((row) => metadata.data?.[row.conversation_id]),
        accounts: metadata.data ?? {},
        next: (data?.length ?? 0) > pageSize,
      };
    },
  });
  if (access.isPending) return <Loading />;
  if (access.error) return <ErrorState error={access.error} />;
  if (!enabled)
    return (
      <p className="text-sm text-muted-foreground">
        Communications require the workspace database update.
      </p>
    );

  const addresses = [
    ...(lead.phone ? [{ channel: "whatsapp" as const, address: lead.phone }] : []),
    ...(lead.email ? [{ channel: "email" as const, address: lead.email }] : []),
    ...(contacts.data ?? []),
  ];
  return (
    <div className="space-y-4" data-testid="lead-communications">
      <div className="flex flex-wrap gap-2">
        {addresses.map((item) => (
          <Button
            key={`${item.channel}:${item.address}`}
            size="sm"
            variant="outline"
            disabled={
              access.data?.[item.channel] !== "full" ||
              !accounts.some(
                (a) =>
                  a.channel === item.channel &&
                  a.status === "connected" &&
                  (a.channel === "whatsapp" ? !!a.owner_id : !a.owner_id),
              )
            }
            onClick={() => setPreset({ channel: item.channel, contact: item.address })}
          >
            {item.channel === "whatsapp" ? <MessageCircle /> : <Mail />}
            {item.address}
          </Button>
        ))}
        {canEdit && (
          <Button size="sm" variant="outline" onClick={() => setEditing((value) => !value)}>
            {editing ? "Close contacts" : "Edit additional contacts"}
          </Button>
        )}
      </div>
      {contacts.error && <ErrorState error={contacts.error} />}
      {editing && contacts.isSuccess && (
        <ContactEditor leadId={lead.id} initial={contacts.data} onDone={() => setEditing(false)} />
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        aria-label="Lead communication channels"
        value={channel}
        onValueChange={(value) => {
          if (value) {
            setChannel(value as typeof channel);
            setPage(0);
          }
        }}
      >
        <ToggleGroupItem value="all">Unified timeline</ToggleGroupItem>
        <ToggleGroupItem value="whatsapp">WhatsApp</ToggleGroupItem>
        <ToggleGroupItem value="email">Email</ToggleGroupItem>
      </ToggleGroup>
      {timeline.isPending && <Loading />}
      {timeline.error && <ErrorState error={timeline.error} />}
      {timeline.data?.rows.length === 0 && (
        <p className="text-sm text-muted-foreground">No visible messages linked to this lead.</p>
      )}
      <ul className="divide-y rounded-lg border">
        {timeline.data?.rows.map((row) => {
          const account = timeline.data.accounts[row.conversation_id]?.account;
          const employee =
            row.sender_display_name ??
            (row.sender_id ? personName(people.get(row.sender_id)) : null);
          const sender =
            row.direction === "outbound"
              ? (employee ?? account?.employee ?? account?.name ?? "Business sender")
              : (row.from_address ?? "Client");
          return (
            <li key={row.id} className="space-y-1 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <ChannelIcon channel={row.comm_conversations.channel} className="size-4" />
                <span className="font-medium">{sender}</span>
                <span className="text-xs text-muted-foreground">
                  {fmtDate(row.provider_timestamp ?? row.created_at, true)}
                </span>
              </div>
              {account && (
                <p className="break-all text-xs text-muted-foreground">
                  {account.name} · {account.address}
                  {account.employee ? ` · ${account.employee}` : ""}
                </p>
              )}
              {row.subject && <p className="font-medium">{row.subject}</p>}
              {row.body && (
                <p className="line-clamp-4 whitespace-pre-wrap break-words">{row.body}</p>
              )}
              <Link
                to="/communications"
                search={{ c: row.conversation_id }}
                className="text-xs text-primary underline"
              >
                Open conversation and attachments
              </Link>
            </li>
          );
        })}
      </ul>
      {(page > 0 || timeline.data?.next) && (
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 0}
            onClick={() => setPage((value) => value - 1)}
          >
            Newer
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!timeline.data?.next}
            onClick={() => setPage((value) => value + 1)}
          >
            Older
          </Button>
        </div>
      )}
      <NewConversationDialog
        open={!!preset}
        onOpenChange={(open) => !open && setPreset(null)}
        preset={
          preset
            ? { ...preset, name: lead.contact_person ?? lead.name, leadId: lead.id }
            : undefined
        }
      />
    </div>
  );
}

function ContactEditor({
  leadId,
  initial,
  onDone,
}: {
  leadId: string;
  initial: LeadContact[];
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(
    initial.map((item) => ({ ...item, key: crypto.randomUUID() })),
  );
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      const { error } = await workspaceRpc(supabase, "comm_save_lead_contacts", {
        _lead: leadId,
        _entries: draft
          .filter((item) => item.address.trim())
          .map(({ channel, address }) => ({ channel, address })),
      });
      if (error) throw error;
      await qc.invalidateQueries({ queryKey: ["comm"] });
      toast.success("Additional lead contacts saved");
      onDone();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="space-y-2 rounded-md border p-3">
      {draft.map((item) => (
        <div key={item.key} className="flex flex-wrap gap-2">
          <Select
            value={item.channel}
            onValueChange={(value) =>
              setDraft((rows) =>
                rows.map((row) =>
                  row.key === item.key ? { ...row, channel: value as CommChannel } : row,
                ),
              )
            }
          >
            <SelectTrigger className="w-32" aria-label="Contact channel">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="whatsapp">WhatsApp</SelectItem>
              <SelectItem value="email">Email</SelectItem>
            </SelectContent>
          </Select>
          <Input
            className="min-w-40 flex-1"
            aria-label="Additional contact address"
            value={item.address}
            onChange={(event) =>
              setDraft((rows) =>
                rows.map((row) =>
                  row.key === item.key ? { ...row, address: event.target.value } : row,
                ),
              )
            }
          />
          <Button
            size="icon"
            variant="ghost"
            aria-label="Remove contact"
            onClick={() => setDraft((rows) => rows.filter((row) => row.key !== item.key))}
          >
            <X />
          </Button>
        </div>
      ))}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={draft.length >= 20}
          onClick={() =>
            setDraft((rows) => [
              ...rows,
              { key: crypto.randomUUID(), channel: "whatsapp", address: "" },
            ])
          }
        >
          <Plus /> Add contact
        </Button>
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          Save contacts
        </Button>
      </div>
    </div>
  );
}
