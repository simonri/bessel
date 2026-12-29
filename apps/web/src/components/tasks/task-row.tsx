import type { TaskSchema } from "@bessel/client";
import { RotateCcw } from "lucide-react";
import { isClaudes } from "@/lib/claude-tasks";
import {
  buildTaskPrompt,
  formatRecurrence,
  isDoneStatus,
} from "@/lib/task-format";
import { cn } from "@/lib/utils";
import { CompleteCheck } from "./complete-check";
import {
  ClaudeLabel,
  DueLabel,
  PriorityFlag,
  ProjectLabel,
  RecurrenceLabel,
} from "./task-chips";
import { SelectBox, useTaskSelection } from "./task-selection";
import { useDelayedComplete } from "./use-delayed-complete";

export function TaskMeta({ task }: { task: TaskSchema }) {
  const recurrence = formatRecurrence(task);
  const hasMeta =
    isClaudes(task) ||
    task.due_date ||
    recurrence ||
    task.project ||
    (task.priority ?? 0) >= 3;
  if (!hasMeta) return null;
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-0.5">
      <PriorityFlag priority={task.priority ?? 0} />
      {isClaudes(task) && <ClaudeLabel task={task} />}
      {recurrence && <RecurrenceLabel label={recurrence} />}
      {task.project && <ProjectLabel name={task.project} />}
      <DueLabel due={task.due_date} />
    </div>
  );
}

/** One task in a list: light, rounded, and satisfying to tick off. The whole row is a larger target for the title's button. */
export function TaskRow({
  task,
  onSelect,
  onComplete,
  onReopen,
  draggableToClaude = false,
}: {
  task: TaskSchema;
  onSelect: () => void;
  onComplete: () => void;
  onReopen?: () => void;
  draggableToClaude?: boolean;
}) {
  const done = isDoneStatus(task.status);
  const { phase, complete } = useDelayedComplete(onComplete);
  const checked = done || phase !== "idle";
  const selection = useTaskSelection();
  const selecting = selection !== null && !done;
  const picked = selecting && selection.selected.has(task.id);
  const activate = selecting ? () => selection.toggle(task.id) : onSelect;

  return (
    <div
      onClick={activate}
      draggable={draggableToClaude && !selecting}
      onDragStart={
        draggableToClaude
          ? (e) => {
              e.dataTransfer.setData(
                "bessel/task-prompt",
                buildTaskPrompt(task),
              );
              e.dataTransfer.setData("bessel/task-id", task.id);
              e.dataTransfer.effectAllowed = "copy";
            }
          : undefined
      }
      className={cn(
        "group flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 outline-none transition-[background-color,opacity,transform] duration-200 ease-out hover:bg-white/[0.06] has-[button:focus-visible]:bg-white/[0.06]",
        phase === "leaving" && "pointer-events-none -translate-x-1 opacity-0",
        picked && "bg-primary-500/[0.08] hover:bg-primary-500/[0.12]",
      )}
    >
      {selecting ? (
        <SelectBox checked={picked} />
      ) : done && onReopen ? (
        <button
          type="button"
          aria-label="Reopen"
          title="Reopen"
          onClick={(e) => {
            e.stopPropagation();
            onReopen();
          }}
          className="flex size-[18px] shrink-0 items-center justify-center rounded-full bg-white/10 text-faint transition-colors hover:bg-white/15 hover:text-normal"
        >
          <RotateCcw className="size-3" />
        </button>
      ) : (
        <CompleteCheck
          checked={checked}
          onToggle={complete}
          label={`Complete ${task.title}`}
        />
      )}
      {/* On one line, with the details at the end; below the title when there isn't room. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">
        <button
          type="button"
          aria-pressed={selecting ? picked : undefined}
          className={cn(
            "min-w-0 flex-[1_1_14rem] cursor-pointer text-left text-13 outline-none leading-snug transition-colors duration-300",
            checked
              ? "text-muted line-through decoration-white/30"
              : "text-strong",
          )}
        >
          {task.title}
        </button>
        <TaskMeta task={task} />
      </div>
    </div>
  );
}
