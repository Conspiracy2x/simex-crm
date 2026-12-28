import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { crmRpc } from "@/lib/customer-workflows";

export function useWorkflowMutation() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const run = async <T>(name: string, args: Record<string, unknown>, done?: (data: T) => void) => {
    if (busy) return;
    setBusy(true);
    try {
      const data = await crmRpc<T>(name, args);
      await Promise.all(
        [
          "crm-sales",
          "crm-company-sales",
          "crm-pipeline",
          "crm-member-activity",
          "crm-categories",
        ].map((key) => qc.invalidateQueries({ queryKey: [key] })),
      );
      done?.(data);
      toast.success("Saved");
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
