import type { Tables, TaskStatus } from "@/lib/crm";
import { dhakaDate } from "@/lib/customer-workflows";

export type DailyTaskDay = "today" | "yesterday";
export type DailyTaskScope = "mine" | "managed";
export type DailyTaskFilter = "all" | "pending" | "completed" | "overdue";

export type DailyTaskCounts = { total: number; completed: number };
export type DailyTaskProgress = DailyTaskCounts & {
  date: string;
  overdue: number;
  historical_estimate: boolean;
  matching: number;
  employees: (DailyTaskCounts & { assignee: string | null })[];
  rows: {
    task: Tables<"tasks">;
    assignee: string | null;
    due_at: string;
    status: TaskStatus;
    customer: string | null;
  }[];
};

export type DailyTaskRow = DailyTaskProgress["rows"][number];

const priorityRank = { urgent: 0, high: 1, normal: 2, low: 3 };

export function orderDailyTaskRows(rows: readonly DailyTaskRow[]) {
  return [...rows].sort(
    (a, b) =>
      Number(a.status === "completed") - Number(b.status === "completed") ||
      Date.parse(a.due_at) - Date.parse(b.due_at) ||
      priorityRank[a.task.priority] - priorityRank[b.task.priority] ||
      a.task.id.localeCompare(b.task.id),
  );
}

export function completedAfterTaskDay(row: DailyTaskRow, date: string) {
  return (
    row.status !== "completed" &&
    row.task.status === "completed" &&
    !!row.task.completed_at &&
    dhakaDate(new Date(row.task.completed_at)) > date
  );
}

export const DAILY_TASK_PAGE_SIZE = 30;

export function taskCompletionPercentage({ completed, total }: DailyTaskCounts) {
  return total ? Math.round((completed / total) * 100) : 0;
}

export function nextDhakaMidnight(now = new Date()) {
  return Date.parse(dhakaDate(now) + "T00:00:00+06:00") + 86_400_000;
}
