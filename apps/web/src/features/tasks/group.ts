import { endOfWeek } from "./days.ts";

export type TaskGroup = "overdue" | "today" | "week" | "later" | "none";

const ORDER: TaskGroup[] = ["overdue", "today", "week", "later", "none"];

export function groupOf(dueOn: string | null, today: string): TaskGroup {
  if (!dueOn) return "none";
  if (dueOn < today) return "overdue";
  if (dueOn === today) return "today";
  return dueOn <= endOfWeek(today) ? "week" : "later";
}

/** Tasks by how soon they are due, in that order and without empty groups. */
export function groupTasks<T extends { dueOn: string | null }>(
  tasks: readonly T[],
  today: string,
): { group: TaskGroup; tasks: T[] }[] {
  return ORDER.map((group) => ({
    group,
    tasks: tasks.filter((task) => groupOf(task.dueOn, today) === group),
  })).filter((entry) => entry.tasks.length > 0);
}
