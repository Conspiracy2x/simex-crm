import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/lib/crm";
import { missingWorkspace, workspaceRpc } from "./managed";

export type CommAccount = Tables<"comm_accounts">;
export type Conversation = Tables<"comm_conversations">;
export type CommMessage = Tables<"comm_messages"> & { sender_display_name?: string | null; comm_attachments: Tables<"comm_attachments">[] };
export type CommAttachment = Tables<"comm_attachments">;
export type Channel = "whatsapp" | "email";

async function listCommAccounts() {
  const { data, error } = await supabase.from("comm_accounts").select("*").order("channel").order("created_at");
  if (error) throw error;
  return data ?? [];
}

export const commAccountsOptions = queryOptions({
  queryKey: ["comm", "accounts"],
  queryFn: listCommAccounts,
});

export const conversationsOptions = queryOptions({
  queryKey: ["comm", "conversations"],
  queryFn: async () => {
    const accounts = await listCommAccounts();
    const eligible = accounts.filter((a) => a.channel === "whatsapp" ? !!a.owner_id : !a.owner_id);
    if (!eligible.length) return { conversations: [], reads: new Map<string, string>(), archived: new Map<string, string>(), metadata: {} };
    const [{ data, error }, { data: reads, error: e2 }] = await Promise.all([
      supabase
        .from("comm_conversations")
        .select("*, leads!comm_conversations_lead_id_fkey(owner_id)")
        .in("account_id", eligible.map((a) => a.id))
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(500),
      supabase.from("comm_reads").select("conversation_id, last_read_at, archived_at"),
    ]);
    if (error) throw error;
    if (e2) throw e2;
    const ids = (data ?? []).map((conversation) => conversation.id);
    const { data: metadata, error: metaError } = ids.length
      ? await workspaceRpc(supabase, "comm_inbox_metadata", { _ids: ids })
      : { data: {}, error: null };
    if (metaError && !missingWorkspace(metaError)) throw metaError;
    return {
      metadata: metadata ?? {},
      conversations: data ?? [],
      reads: new Map((reads ?? []).map((r) => [r.conversation_id, r.last_read_at])),
      archived: new Map((reads ?? []).filter((r) => r.archived_at).map((r) => [r.conversation_id, r.archived_at as string])),
    };
  },
});

/** The signed-in person's own drafts (author-only under RLS). */
export const myDraftsOptions = queryOptions({
  queryKey: ["comm", "drafts"],
  queryFn: async () => {
    const { data, error } = await supabase.from("comm_drafts").select("conversation_id, updated_at").limit(500);
    if (error) throw error;
    return new Map((data ?? []).map((d) => [d.conversation_id, d.updated_at]));
  },
});

export type CommDraft = Tables<"comm_drafts">;
export const draftOptions = (conversationId: string) =>
  queryOptions({
    queryKey: ["comm", "draft", conversationId],
    queryFn: async () => {
      const { data, error } = await supabase.from("comm_drafts").select("*").eq("conversation_id", conversationId).maybeSingle();
      if (error) throw error;
      return data;
    },
    staleTime: Infinity,
  });

export type CommNote = Tables<"comm_notes">;
export const notesOptions = (conversationId: string) =>
  queryOptions({
    queryKey: ["comm", "notes", conversationId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("comm_notes")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true })
        .limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });

export type CommPreferences = Pick<Tables<"comm_preferences">, "notify_whatsapp" | "notify_email" | "notify_assigned">;
export const commPrefsOptions = queryOptions({
  queryKey: ["comm", "prefs"],
  queryFn: async (): Promise<CommPreferences> => {
    const { data, error } = await supabase
      .from("comm_preferences")
      .select("notify_whatsapp, notify_email, notify_assigned")
      .maybeSingle();
    if (error) throw error;
    return data ?? { notify_whatsapp: true, notify_email: true, notify_assigned: true };
  },
});

export const messagesOptions = (conversationId: string) =>
  queryOptions({
    queryKey: ["comm", "messages", conversationId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("comm_messages")
        .select("*, comm_attachments(*)")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []).reverse() as CommMessage[];
    },
  });

export const leadConversationsOptions = (leadId: string) =>
  queryOptions({
    queryKey: ["comm", "lead", leadId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("comm_conversations")
        .select("*")
        .eq("lead_id", leadId)
        .order("last_message_at", { ascending: false, nullsFirst: false });
      if (error) throw error;
      return data ?? [];
    },
  });

/** Communication events for a lead's activity timeline, read from the message records themselves. */
export const leadCommEventsOptions = (leadId: string) =>
  queryOptions({
    queryKey: ["comm", "lead-events", leadId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("comm_messages")
        .select("id, direction, kind, subject, body, created_at, provider_timestamp, sender_id, status, conversation_id, comm_conversations!inner(lead_id, channel, contact_name, contact_address)")
        .eq("comm_conversations.lead_id", leadId)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

export async function attachmentUrl(a: Pick<CommAttachment, "bucket" | "storage_path">) {
  if (!a.storage_path) throw new Error("This file is still being fetched");
  const { data, error } = await supabase.storage.from(a.bucket).download(a.storage_path);
  if (error) throw error;
  return URL.createObjectURL(data);
}

/** Joins the organization's data-free doorbell and refetches communication queries when it rings. */
export function useCommDoorbell(orgId: string | null | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!orgId) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let subscribedOnce = false;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: ["comm"] }), 300);
    };
    const channel = supabase
      .channel(`comm:${orgId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, refresh)
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        if (subscribedOnce) refresh();
        else {
          const st = qc.getQueryState(conversationsOptions.queryKey);
          if (st && st.fetchStatus !== "fetching" && Date.now() - st.dataUpdatedAt > 10000) refresh();
        }
        subscribedOnce = true;
      });
    void supabase.realtime.setAuth();
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [orgId, qc]);
}

export function contactLabel(c: Pick<Conversation, "contact_name" | "contact_address" | "channel">) {
  if (c.contact_name) return c.contact_name;
  return c.channel === "whatsapp" ? `+${c.contact_address}` : c.contact_address;
}

export const workspaceAccessOptions = queryOptions({
  queryKey: ["comm", "workspace-access"],
  queryFn: async () => {
    const { data, error } = await workspaceRpc(supabase, "comm_workspace_access", undefined);
    if (missingWorkspace(error)) return null;
    if (error) throw error;
    return data;
  },
});

export const reusableRepliesOptions = queryOptions({
  queryKey: ["comm", "reusable-replies"],
  queryFn: async () => {
    const { data, error } = await workspaceRpc(supabase, "comm_replies", undefined);
    if (missingWorkspace(error)) return [];
    if (error) throw error;
    return data ?? [];
  },
});

export const conversationDetailOptions = (id: string | undefined) =>
  queryOptions({
    queryKey: ["comm", "selected", id],
    enabled: !!id,
    queryFn: async () => {
      if (!id) return null;
      const { data: conversation, error } = await supabase.from("comm_conversations")
        .select("*").eq("id", id).maybeSingle();
      if (error) throw error;
      if (!conversation) return null;
      const { data: metadata, error: metaError } = await workspaceRpc(supabase, "comm_inbox_metadata", { _ids: [id] });
      if (metaError && !missingWorkspace(metaError)) throw metaError;
      return { conversation, metadata: metadata?.[id] };
    },
  });
