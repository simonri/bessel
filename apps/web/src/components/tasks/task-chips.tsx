import type { TaskSchema } from "@bessel/client";
import { Flag, Repeat } from "lucide-react";
import { ClaudeIcon } from "@/components/canvas/brand-icons";
import { claudeProgress } from "@/lib/claude-tasks";
import { type DueTone, describeDue, PRIORITY_CONFIG } from "@/lib/task-format";
import { cn } from "@/lib/utils";
import { projectDotColor } from "./project-colors";

const META = "inline-flex items-center gap-1.5 whitespace-nowrap text-12";

const DUE_TONE: Record<DueTone, string> = {
  overdue: "text-normal",
  today: "text-primary-300",
  upcoming: "text-muted",
};

export function DueLabel({ due }: { due: Date | string | null | undefined }) {
  const info = describeDue(due);
  if (!info) return null;
  return <span className={cn(META, DUE_TONE[info.tone])}>{info.label}</span>;
}

export function ProjectLabel({ name }: { name: string }) {
  return (
    <span className={cn(META, "min-w-0 max-w-full text-muted")}>
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: projectDotColor(name) }}
      />
      <span className="truncate">{name}</span>
    </span>
  );
}

export function RecurrenceLabel({ label }: { label: string }) {
  return (
    <span className={cn(META, "text-muted")}>
      <Repeat className="size-3" />
      {label}
    </span>
  );
}

export function ClaudeLabel({ task }: { task: TaskSchema }) {
  return (
    <span className={cn(META, "text-muted")}>
      <ClaudeIcon className="size-3" />
      {claudeProgress(task)}
    </span>
  );
}

export function PriorityFlag({ priority }: { priority: number }) {
  if (priority < 3) return null;
  const config = PRIORITY_CONFIG[priority] ?? PRIORITY_CONFIG[0];
  return (
    <Flag
      aria-label={`${config.label} priority`}
      className={cn("size-3 fill-current", config.color)}
    />
  );
}
