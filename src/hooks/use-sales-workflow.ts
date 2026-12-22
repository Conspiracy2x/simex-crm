import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { crmRpc } from "@/lib/customer-workflows";

export const statusLabel: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  returned: "Returned",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
};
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
          "crm-deliveries",
          "crm-report",
          "crm-company-sales",
          "crm-products",
          "crm-categories",
          "crm-supply-totals",
          "crm-historical-supplies",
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
