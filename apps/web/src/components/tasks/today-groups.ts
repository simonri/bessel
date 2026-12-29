import type { TaskSchema } from "@bessel/client";
import { isClaudes } from "@/lib/claude-tasks";
import { daysUntilDue, isRepeatingTask } from "@/lib/task-format";

export type WhenKey =
  | "doing"
  | "review"
  | "overdue"
  | "today"
  | "week"
  | "later"
  | "someday"
  | "claude";

export interface WhenGroup {
  key: WhenKey;
  label: string;
  tasks: TaskSchema[];
}

const GROUPS: { key: WhenKey; label: string }[] = [
  { key: "doing", label: "Doing" },
  { key: "review", label: "In review" },
  { key: "overdue", label: "From earlier" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "later", label: "Later" },
  { key: "someday", label: "Someday" },
  { key: "claude", label: "With Claude" },
];

function isOpen(task: TaskSchema): boolean {
  const status = task.status ?? "todo";
  return (
    status === "todo" || status === "in_progress" || status === "in_review"
  );
}

function whenOf(task: TaskSchema, now: Date): WhenKey {
  if (isClaudes(task)) return "claude";
  if (task.status === "in_progress") return "doing";
  if (task.status === "in_review") return "review";
  if (!task.due_date) return "someday";
  const days = daysUntilDue(task.due_date, now);
  if (days < 0) return "overdue";
  if (days === 0) return "today";
  if (days < 7) return "week";
  return "later";
}

export function isDueTodayOrEarlier(
  task: TaskSchema,
  now = new Date(),
): boolean {
  return task.due_date != null && daysUntilDue(task.due_date, now) <= 0;
}

/** A routine that's due today or was due earlier; one due later waits until its day. */
function isDueRoutine(task: TaskSchema, now: Date): boolean {
  return isRepeatingTask(task) && isDueTodayOrEarlier(task, now);
}

/** Routines not due yet, soonest first. */
export function upcomingRoutines(
  tasks: TaskSchema[],
  now = new Date(),
): TaskSchema[] {
  return tasks
    .filter(
      (t) => isOpen(t) && isRepeatingTask(t) && !isDueTodayOrEarlier(t, now),
    )
    .sort(
      (a, b) =>
        (a.due_date
          ? daysUntilDue(a.due_date, now)
          : Number.POSITIVE_INFINITY) -
        (b.due_date ? daysUntilDue(b.due_date, now) : Number.POSITIVE_INFINITY),
    );
}

/** Open tasks by when they're due, in display order. Routines only show up once they're due. */
export function groupTasksByWhen(
  tasks: TaskSchema[],
  now = new Date(),
): WhenGroup[] {
  const buckets = new Map<WhenKey, TaskSchema[]>(
    GROUPS.map((g) => [g.key, []]),
  );
  for (const task of tasks) {
    if (!isOpen(task) || (isRepeatingTask(task) && !isDueRoutine(task, now)))
      continue;
    buckets.get(whenOf(task, now))?.push(task);
  }
  buckets
    .get("overdue")
    ?.sort(
      (a, b) => daysUntilDue(a.due_date!, now) - daysUntilDue(b.due_date!, now),
    );
  // Urgent first within each group; the sort is stable, so equal priorities keep the order above.
  for (const groupTasks of buckets.values()) {
    groupTasks.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }
  return GROUPS.flatMap(({ key, label }) => {
    const groupTasks = buckets.get(key) ?? [];
    return groupTasks.length > 0 ? [{ key, label, tasks: groupTasks }] : [];
  });
}
