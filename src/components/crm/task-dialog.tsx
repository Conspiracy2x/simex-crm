import { TaskVehicleLink } from "./vehicle-workspace";
import { useMapReporting } from "@/hooks/use-map-reporting";
import { useWorkflowOptions, workflowLabels } from "@/hooks/use-workflow-options";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PRIORITIES,
  TASK_STATUSES,
  type LeadPriority,
  type TaskStatus,
  type Tables,
} from "@/lib/crm";
import { displayTaskTitle } from "@/lib/task-display";
import { dhakaDate } from "@/lib/customer-workflows";
import { useMe } from "@/hooks/use-me";
import { usePeople } from "@/hooks/use-directory";
import { PersonSelect, fromLocalInput, toLocalInput } from "./common";

export type Task = Tables<"tasks">;

export function TaskDialog({
  open,
  onOpenChange,
  task,
  leadId,
  leadTeamId,
  defaultTitle,
  customerName,
  defaultDescription,
  useDhakaSchedule = false,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  task?: Task | null;
  leadId?: string | null;
  leadTeamId?: string | null;
  defaultTitle?: string;
  customerName?: string | null;
  defaultDescription?: string;
  useDhakaSchedule?: boolean;
}) {
  const me = useMe();
  const { data: workflowOptions } = useWorkflowOptions();
  const qc = useQueryClient();
  const roster = useMapReporting();
  const { data: people = [] } = usePeople();
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [assignee, setAssignee] = useState<string | null>(me.id);
  const [priority, setPriority] = useState<LeadPriority>("normal");
  const [due, setDue] = useState("");
  const [status, setStatus] = useState<TaskStatus>("pending");
  const [busy, setBusy] = useState(false);

  const initializedIdentity = useRef<string | null>(null);
  const initialTitle = useRef("");
  useEffect(() => {
    if (!open) {
      initializedIdentity.current = null;
      return;
    }
    const identity = `${me.id}:${task?.id ?? leadId ?? "new"}`;
    if (initializedIdentity.current === identity) return;
    initializedIdentity.current = identity;
    initialTitle.current = task ? displayTaskTitle(task, customerName) : (defaultTitle ?? "");
    setTitle(initialTitle.current);
    setDesc(task?.description ?? defaultDescription ?? "");
    setAssignee(task?.assigned_to ?? me.id);
    setPriority(task?.priority ?? "normal");
    setDue(
      useDhakaSchedule
        ? task
          ? task.due_at
            ? new Date(Date.parse(task.due_at) + 21_600_000).toISOString().slice(0, 16)
            : ""
          : `${dhakaDate()}T23:59`
        : toLocalInput(task?.due_at),
    );
    setStatus(task?.status ?? "pending");
  }, [open, task, me.id, defaultTitle, defaultDescription, useDhakaSchedule, customerName, leadId]);

  // UI hint of who can receive the task; the database enforces the real rule.
  const assignable = people.filter(
    (p) =>
      p.status === "active" &&
      (p.id === me.id ||
        me.isAdmin ||
        (me.isManager &&
          p.role === "employee" &&
          roster.data?.some((member) => member.id === p.id))),
  );

  async function submit() {
    if (!title.trim()) return void toast.error("Title is required");
    if (useDhakaSchedule && !task && !due) return void toast.error("Choose a due date");
    const dhakaDue = useDhakaSchedule && due ? Date.parse(`${due}:00+06:00`) : null;
    if (dhakaDue !== null && !Number.isFinite(dhakaDue))
      return void toast.error("Choose a valid due date");
    setBusy(true);
    const payload = {
      title: task && title === initialTitle.current ? task.title : title.trim(),
      description: desc.trim() || null,
      assigned_to: assignee,
      priority,
      due_at: dhakaDue === null ? fromLocalInput(due) : new Date(dhakaDue).toISOString(),
      status,
    };
    const { error } = task
      ? await supabase.from("tasks").update(payload).eq("id", task.id)
      : await supabase.from("tasks").insert({
          ...payload,
          lead_id: leadId ?? null,
          organization_id: me.profile.organization_id,
          created_by: me.id,
        });
    setBusy(false);
    if (error) return void toast.error(error.message);
    toast.success(task ? "Task updated" : "Task created");
    void qc.invalidateQueries({ queryKey: ["tasks"] });
    void qc.invalidateQueries({ queryKey: ["lead-detail"] });
    void qc.invalidateQueries({ queryKey: ["map-tasks"] });
    void qc.invalidateQueries({ queryKey: ["crm-member-activity"] });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>
            {task ? "Edit task" : leadId ? "Schedule follow-up" : "New task"}
          </DialogTitle>
          <DialogDescription>
            {leadTeamId === undefined
              ? "Tasks can be linked to a lead or stand alone."
              : "This task is linked to the lead."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {open && task?.kind === "site_visit" && (
            <TaskVehicleLink taskId={task.id} assignee={task.assigned_to} due={task.due_at} />
          )}
          {!task && (
            <div className="space-y-1.5">
              <Label htmlFor="task-quick-type">Quick task title</Label>
              <select
                id="task-quick-type"
                value=""
                onChange={(event) => setTitle(event.target.value)}
                className="h-10 w-full rounded-md border bg-background px-2 text-sm"
              >
                <option value="">Choose a common task</option>
                {workflowLabels(workflowOptions, "task_type").map((label) => (
                  <option key={label}>{label}</option>
                ))}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="task-title">Title *</Label>
            <Input id="task-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="task-description">Description</Label>
            <Textarea
              id="task-description"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              rows={3}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Assigned to</Label>
              <PersonSelect people={assignable} value={assignee} onChange={setAssignee} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-due">{useDhakaSchedule ? "Due (Asia/Dhaka)" : "Due"}</Label>
              <Input
                id="task-due"
                type="datetime-local"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Priority</Label>
              <Select value={priority} onValueChange={(v) => setPriority(v as LeadPriority)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PRIORITIES.map((p) => (
                    <SelectItem key={p.value} value={p.value}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TASK_STATUSES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DialogFooter className="flex-col-reverse gap-2 sm:flex-row">
          <Button variant="ghost" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="w-full sm:w-auto" onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
