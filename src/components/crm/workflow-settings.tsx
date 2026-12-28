import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField, compactSelect } from "./customer-workspace";
import { ManageSalesCategories } from "./catalog-editors";
import { crmRpc } from "@/lib/customer-workflows";
import {
  useWorkflowOptions,
  workflowKinds,
  type WorkflowKind,
  type WorkflowOption,
} from "@/hooks/use-workflow-options";

export function WorkflowSettings() {
  const options = useWorkflowOptions();
  const client = useQueryClient();
  const [kind, setKind] = useState<WorkflowKind>("visit_purpose");
  const [selected, setSelected] = useState<WorkflowOption | "new" | null>(null);
  const [categories, setCategories] = useState(false);
  const rows = (options.data ?? []).filter((option) => option.kind === kind);
  const mutation = useMutation({
    mutationFn: (input: { id: string | null; label: string; position: number; active: boolean }) =>
      crmRpc("crm_save_dropdown_option", {
        _id: input.id,
        _kind: kind,
        _label: input.label,
        _position: input.position,
        _active: input.active,
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["crm-workflow-options"] });
      setSelected(null);
      toast.success("Option saved");
    },
    onError: (error) => toast.error(error.message),
  });
  const editing = selected === "new" ? null : selected;
  return (
    <section
      className="space-y-3 rounded-xl border bg-card p-5"
      aria-labelledby="workflow-options-title"
    >
      <h2 id="workflow-options-title" className="font-semibold">
        Workflow options
      </h2>
      <p className="text-sm text-muted-foreground">
        Set which options appear on new records. Existing records keep their saved labels.
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <FormField label="Option group">
          <select
            className={compactSelect}
            value={kind}
            disabled={mutation.isPending}
            onChange={(event) => {
              setKind(event.target.value as WorkflowKind);
              setSelected(null);
            }}
          >
            {Object.entries(workflowKinds).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        <Button variant="outline" type="button" onClick={() => setSelected("new")}>
          Add option
        </Button>
        <Button variant="outline" type="button" onClick={() => setCategories(true)}>
          Product categories
        </Button>
      </div>
      {options.isPending && (
        <p role="status" className="text-sm">
          Loading workflow options…
        </p>
      )}
      {options.isError && (
        <Button variant="ghost" onClick={() => void options.refetch()}>
          Couldn’t load options · Retry
        </Button>
      )}
      <ul className="max-h-72 divide-y overflow-y-auto">
        {rows.map((option) => (
          <li
            key={option.id}
            className="flex min-w-0 items-center justify-between gap-2 py-1.5 text-sm"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {option.label}
              {!option.active && <span className="text-muted-foreground"> · Archived</span>}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Edit ${option.label}`}
              disabled={mutation.isPending}
              onClick={() => setSelected(option)}
            >
              Edit
            </Button>
          </li>
        ))}
      </ul>
      {selected && (
        <form
          key={editing?.id ?? "new"}
          className="grid gap-3 rounded-lg border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (mutation.isPending) return;
            const data = new FormData(event.currentTarget);
            mutation.mutate({
              id: editing?.id ?? null,
              label: String(data.get("label") ?? "").trim(),
              position: Number(data.get("position")),
              active: data.has("active"),
            });
          }}
        >
          <h3 className="text-sm font-medium">{editing ? "Edit option" : "New option"}</h3>
          <FormField label="Label">
            <Input name="label" required maxLength={120} defaultValue={editing?.label} />
          </FormField>
          <FormField label="Display order">
            <Input
              name="position"
              type="number"
              required
              min={0}
              max={100000}
              defaultValue={
                editing?.position ??
                Math.min(100000, Math.max(0, ...rows.map((row) => row.position)) + 10)
              }
            />
          </FormField>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="active" defaultChecked={editing?.active ?? true} /> Show on
            new records
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit" disabled={mutation.isPending}>
              Save option
            </Button>
            <Button
              size="sm"
              type="button"
              variant="ghost"
              disabled={mutation.isPending}
              onClick={() => setSelected(null)}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
      {categories && <ManageSalesCategories close={() => setCategories(false)} />}
    </section>
  );
}
