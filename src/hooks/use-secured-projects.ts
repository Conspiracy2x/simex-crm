import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export function useSecuredProjectsRealtime(orgId: string) {
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let salesTimer: ReturnType<typeof setTimeout>;
    const recentSalesKey = ["crm-sales", "recent"];
    const keys = ["leads", "lead", "lead-detail", "crm-pipeline"];
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const key of keys) void qc.invalidateQueries({ queryKey: [key] });
        void qc.invalidateQueries({ queryKey: recentSalesKey });
      }, 250);
    };
    const refreshSales = () => {
      clearTimeout(salesTimer);
      salesTimer = setTimeout(() => {
        for (const key of [
          "crm-sales",
          "crm-company-sales",
          "crm-pipeline",
          "crm-member-activity",
          "fleet",
        ]) {
          void qc.invalidateQueries({ queryKey: [key] });
        }
      }, 250);
    };
    const reset = () => {
      clearTimeout(timer);
      for (const key of keys) void qc.resetQueries({ queryKey: [key] });
      void qc.resetQueries({ queryKey: recentSalesKey });
      void qc.resetQueries({ queryKey: ["leads-log"] });
      void qc.resetQueries({ queryKey: ["locations", "latest"] });
      for (const key of [
        "me",
        "people",
        "profile-avatar",
        "teams",
        "company-categories",
        "map-tasks",
        "crm-pipeline",
        "crm-reporting",
        "crm-last-visits",
        "crm-visits",
        "crm-meetings",
        "crm-member-activity",
        "crm-workflow-options",
        "fleet",
      ]) {
        void qc.resetQueries({ queryKey: [key] });
      }
    };
    void supabase.realtime.setAuth();
    const channel = supabase
      .channel(`secured-projects:${orgId}`, { config: { private: true } })
      .on("broadcast", { event: "changed" }, refresh)
      .on("broadcast", { event: "fleet_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["fleet"] });
      })
      .on("broadcast", { event: "access_changed" }, reset)
      .on("broadcast", { event: "sales_changed" }, refreshSales)
      .on("broadcast", { event: "workflow_options_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["crm-workflow-options"] });
      })
      .on("broadcast", { event: "pipeline_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["crm-pipeline"] });
        void qc.invalidateQueries({ queryKey: ["leads", "page"] });
      })
      .on("broadcast", { event: "visits_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["crm-last-visits"] });
        void qc.invalidateQueries({ queryKey: ["leads", "page"] });
        void qc.invalidateQueries({ queryKey: ["crm-visits"] });
        void qc.invalidateQueries({ queryKey: ["crm-member-activity"] });
      })
      .on("broadcast", { event: "categories_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["company-categories"] });
      })
      .on("broadcast", { event: "map_tasks_changed" }, () => {
        void qc.invalidateQueries({ queryKey: ["map-tasks"] });
        void qc.invalidateQueries({ queryKey: ["crm-member-activity"] });
        void qc.invalidateQueries({ queryKey: ["tasks"] });
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        refresh();
        for (const key of [
          "people",
          "teams",
          "company-categories",
          "map-tasks",
          "crm-pipeline",
          "crm-reporting",
          "crm-last-visits",
          "crm-visits",
          "crm-meetings",
          "crm-member-activity",
          "fleet",
        ]) {
          void qc.invalidateQueries({ queryKey: [key] });
        }
      });
    return () => {
      clearTimeout(timer);
      clearTimeout(salesTimer);
      void supabase.removeChannel(channel);
    };
  }, [orgId, qc]);
}
