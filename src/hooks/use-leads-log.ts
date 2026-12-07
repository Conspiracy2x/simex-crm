import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { leadsLogPage } from "@/lib/leads-log";

export type LogArgs = Database["public"]["Functions"]["get_leads_log"]["Args"];

export async function fetchLeadsLog(args: LogArgs, signal?: AbortSignal) {
  const request = supabase.rpc("get_leads_log", args);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw error;
  return leadsLogPage.parse(data);
}

export function useLeadsLogRealtime(org: string) {
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const key = ["leads-log"];
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void qc.invalidateQueries({ queryKey: key });
      }, 250);
    };
    const reset = () => {
      clearTimeout(timer);
      void qc.resetQueries({ queryKey: key });
    };
    void supabase.realtime.setAuth();
    const log = supabase
      .channel(`leads-log:${org}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, refresh)
      .on("broadcast", { event: "access_changed" }, reset)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") reset();
      });
    const communications = supabase
      .channel(`comm:${org}`, { config: { private: true } })
      .on("broadcast", { event: "mailbox_access_changed" }, reset)
      .subscribe();
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(log);
      void supabase.removeChannel(communications);
    };
  }, [org, qc]);
}
