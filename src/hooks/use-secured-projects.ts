import { useEffect } from "react";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";

type ProjectFilters = Database["public"]["Functions"]["secured_projects"]["Args"];
const projectSummary = z.object({
  currency: z.literal("BDT"),
  total: z.string(),
  month: z.string(),
  count: z.number(),
  rows: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      company_name: z.string().nullable(),
      progress: z.number(),
      owner_id: z.string().nullable(),
      team_id: z.string().nullable(),
      latitude: z.number().nullable(),
      longitude: z.number().nullable(),
      locked_in_at: z.string().nullable(),
      amount: z.string(),
    }),
  ),
});

export function securedProjectsOptions(
  scope: { user: string; org: string },
  filters: ProjectFilters = {},
) {
  return queryOptions({
    queryKey: ["secured-projects", scope, filters],
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase.rpc("secured_projects", filters).abortSignal(signal);
      if (error) throw error;
      return projectSummary.parse(data);
    },
  });
}

export function useSecuredProjectsRealtime(orgId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const keys = ["leads", "lead", "lead-detail", "secured-projects"];
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
      }, 250);
    };
    const reset = () => {
      clearTimeout(timer);
      for (const key of keys) void qc.resetQueries({ queryKey: [key] });
      void qc.resetQueries({ queryKey: ["leads-log"] });
      for (const key of ["me", "people", "teams", "company-categories", "map-tasks"]) {
        void qc.resetQueries({ queryKey: [key] });
      }
    };
    void supabase.realtime.setAuth();
    const channel = supabase
      .channel(`secured-projects:${orgId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, refresh)
      .on("broadcast", { event: "access_changed" }, reset)
      .on("broadcast", { event: "categories_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["company-categories"] });
      })
      .on("broadcast", { event: "map_tasks_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["map-tasks"] });
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        refresh();
        for (const key of ["people", "teams", "company-categories"]) {
          void qc.invalidateQueries({ queryKey: [key] });
        }
      });
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [orgId, qc]);
}
