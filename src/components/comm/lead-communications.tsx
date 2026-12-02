import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Mail, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Lead } from "@/hooks/use-leads";
import { commAccountsOptions, contactLabel, leadConversationsOptions, workspaceAccessOptions } from "@/lib/comm/data";
import { Loading, TimeAgo } from "@/components/crm/common";
import { ChannelIcon } from "./parts";
import { NewConversationDialog } from "./new-conversation";

/** The lead dossier's Communications section: linked conversations plus quick starts. */
export function LeadCommunications({ lead }: { lead: Lead }) {
  const { data: access } = useQuery(workspaceAccessOptions);
  const hasAccess = !!access && (access.email !== "none" || access.whatsapp !== "none");
  const convs = useQuery({ ...leadConversationsOptions(lead.id), enabled: hasAccess });
  const { data: accounts = [] } = useQuery({ ...commAccountsOptions, enabled: hasAccess });
  const hasWa = access?.whatsapp === "full" && accounts.some((a) => a.channel === "whatsapp" && !a.owner_id && a.status === "connected");
  const hasMail = access?.email === "full" && accounts.some((a) => a.channel === "email" && !a.owner_id && a.status === "connected");
  const [preset, setPreset] = useState<{ channel: "whatsapp" | "email"; contact: string } | null>(null);

  return (
    <div className="space-y-4" data-testid="lead-communications">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!hasWa || !lead.phone} onClick={() => setPreset({ channel: "whatsapp", contact: lead.phone ?? "" })}>
          <MessageCircle /> WhatsApp
        </Button>
        <Button size="sm" variant="outline" disabled={!hasMail || !lead.email} onClick={() => setPreset({ channel: "email", contact: lead.email ?? "" })}>
          <Mail /> Email
        </Button>
      </div>
      {(!hasWa || !hasMail) && (
        <p className="text-xs text-muted-foreground">
          Ask the Developer for channel access and a connected company sender.
        </p>
      )}
      {convs.isLoading ? (
        <Loading />
      ) : (convs.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No conversations linked to this lead yet. Messages from its phone number or email are linked automatically.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {convs.data!.map((c) => (
            <li key={c.id}>
              <Link to="/communications" search={{ c: c.id }} className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-3 px-3 py-2.5 hover:bg-muted/60">
                <ChannelIcon channel={c.channel} className="mt-0.5 size-4" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{c.channel === "email" && c.subject ? c.subject : contactLabel(c)}</span>
                  <span className="block truncate text-xs text-muted-foreground">{c.last_message_preview ?? "No messages yet"}</span>
                </span>
                <span className="text-xs text-muted-foreground"><TimeAgo date={c.last_message_at} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <NewConversationDialog
        open={!!preset}
        onOpenChange={(o) => !o && setPreset(null)}
        preset={preset ? { ...preset, name: lead.contact_person ?? lead.name, leadId: lead.id } : undefined}
      />
    </div>
  );
}
