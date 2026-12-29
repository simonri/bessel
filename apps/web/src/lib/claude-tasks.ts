import type { TaskSchema } from "@bessel/client";
import { format } from "date-fns";
import { daysUntilDue, isRepeatingTask } from "@/lib/task-format";

const STOCKHOLM_HOUR = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Stockholm",
  hour: "2-digit",
  hourCycle: "h23",
});

/** When Claude starts on what it was given: 05:30 in Sweden, by the clock here. */
export function claudeStarts(now = new Date()): string {
  const at = new Date(now);
  at.setUTCHours(5, 30, 0, 0);
  at.setUTCHours(10 - Number(STOCKHOLM_HOUR.format(at)));
  return format(at, "HH:mm");
}

export function isClaudes(task: TaskSchema): boolean {
  return task.assignee === "claude";
}

/** How far Claude has come with a task it was given. */
export function claudeProgress(task: TaskSchema, now = new Date()): string {
  if (task.status === "in_progress") return "Claude is on it";
  if (task.status === "in_review") return "Claude is done";
  const waitsForItsDay =
    isRepeatingTask(task) &&
    task.due_date != null &&
    daysUntilDue(task.due_date, now) > 0;
  if (task.status === "done" || task.status === "cancelled" || waitsForItsDay)
    return "Claude";
  return `Claude, starts ${claudeStarts(now)}`;
}
