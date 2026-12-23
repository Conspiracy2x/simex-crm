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

export const DAILY_TASK_PAGE_SIZE = 30;

export function taskCompletionPercentage({ completed, total }: DailyTaskCounts) {
  return total ? Math.round((completed / total) * 100) : 0;
}

export function nextDhakaMidnight(now = new Date()) {
  return Date.parse(dhakaDate(now) + "T00:00:00+06:00") + 86_400_000;
}
