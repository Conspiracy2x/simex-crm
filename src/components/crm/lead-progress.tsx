import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { Slider } from "@/components/ui/slider";
import { supabase } from "@/integrations/supabase/client";
import { leadQueryOptions, useInvalidateLead, type Lead } from "@/hooks/use-leads";
import { usePeopleMap, personName } from "@/hooks/use-directory";
import { fmtDate } from "./common";
export function LeadProgress({
  lead,
  editable,
  details = false,
}: {
  lead: Lead;
  editable?: boolean;
  details?: boolean;
}) {
  const [value, setValue] = useState(lead.progress);
  const [busy, setBusy] = useState(false);
  const invalidate = useInvalidateLead();
  const people = usePeopleMap();
  const access = useQuery({ ...leadQueryOptions(lead.id), enabled: editable === undefined });
  const canEdit =
    editable ??
    ["admin", "manager", "owner", "creator", "editor"].includes(access.data?.access ?? "");
  useEffect(() => setValue(lead.progress), [lead.progress]);
  async function save(values: number[]) {
    const p = values[0];
    if (p === undefined || p === lead.progress) return;
    setBusy(true);
    const { error } = await supabase.rpc("set_lead_progress", { _lead_id: lead.id, _progress: p });
    setBusy(false);
    if (error) {
      setValue(lead.progress);
      toast.error(error.message);
    } else {
      invalidate(lead.id);
      toast.success("Progress saved");
    }
  }
  return (
    <div className="min-w-32 space-y-1" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-3">
        <Slider
          className="h-11 flex-1"
          aria-label={`Progress for ${lead.name}`}
          min={0}
          max={100}
          step={1}
          value={[value]}
          disabled={!canEdit || busy}
          onValueChange={(v) => setValue(v[0] ?? 0)}
          onValueCommit={(v) => void save(v)}
        />
        <span className="w-10 text-right text-xs tabular-nums">{value}%</span>
      </div>
      {details && lead.progress_updated_at && (
        <p className="text-xs text-muted-foreground">
          {personName(people.get(lead.progress_updated_by ?? ""))} ·{" "}
          {fmtDate(lead.progress_updated_at, true)}
        </p>
      )}
    </div>
  );
}
