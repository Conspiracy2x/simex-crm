import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/lib/crm";

export type CommAccount = Tables<"comm_accounts">;
export type Conversation = Tables<"comm_conversations">;
export type CommMessage = Tables<"comm_messages"> & { comm_attachments: Tables<"comm_attachments">[] };
export type CommAttachment = Tables<"comm_attachments">;
export type Channel = "whatsapp" | "email";

export const commAccountsOptions = queryOptions({
  queryKey: ["comm", "accounts"],
  queryFn: async () => {
    const { data, error } = await supabase
      .from("comm_accounts")
      .select("*")
      .order("channel")
      .order("created_at");
    if (error) throw error;
    return data ?? [];
  },
});

export const conversationsOptions = queryOptions({
  queryKey: ["comm", "conversations"],
  queryFn: async () => {
    const [{ data, error }, { data: reads, error: e2 }] = await Promise.all([
      supabase
        .from("comm_conversations")
        .select("*")
        .order("last_message_at", { ascending: false, nullsFirst: false })
        .limit(500),
      supabase.from("comm_reads").select("conversation_id, last_read_at"),
    ]);
    if (error) throw error;
    if (e2) throw e2;
    return { conversations: data ?? [], reads: new Map((reads ?? []).map((r) => [r.conversation_id, r.last_read_at])) };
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
        .order("created_at", { ascending: true })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as CommMessage[];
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
