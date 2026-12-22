import type { TaskSchema } from "@bessel/client";
import { Check, Play } from "lucide-react";
import { TaskMeta } from "@/components/tasks/task-row";
import { PrimaryButton, QuietButton, SoftButton } from "@/components/ui-kit";
import { cn } from "@/lib/utils";
import { CARD } from "./block";

/** The one thing to do now, big enough to be the first thing read. */
export function FocusCard({
  title,
  why,
  task,
  onOpen,
  onStart,
  onComplete,
  onSkip,
}: {
  title: string;
  /** Why this one today, when Claude chose it. */
  why?: string | null;
  /** The task behind it; what Claude chose may not be one. */
  task: TaskSchema | null;
  onOpen?: () => void;
  onStart?: () => void;
  onComplete: () => void;
  /** Absent when there's nothing else to do instead. */
  onSkip?: () => void;
}) {
  const started = task?.status === "in_progress";
  return (
    <section
      aria-label={started ? "Doing now" : "Start here"}
      className={cn(CARD, "flex flex-col gap-3 p-5")}
    >
      <p className="text-12 font-medium text-primary-300">
        {started ? "Doing now" : "Start here"}
      </p>
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        className="self-start text-left type-title text-white/95 transition-colors duration-150 hover:text-white"
      >
        {title}
      </button>
      {why && (
        <p className="max-w-prose text-13 leading-relaxed text-white/60">
          {why}
        </p>
      )}
      {task && <TaskMeta task={task} />}
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {started || !onStart ? (
          <PrimaryButton onClick={onComplete}>
            <Check />
            Done
          </PrimaryButton>
        ) : (
          <>
            <PrimaryButton onClick={onStart}>
              <Play />
              Start
            </PrimaryButton>
            <SoftButton size="default" onClick={onComplete}>
              <Check />
              Already done
            </SoftButton>
          </>
        )}
        {onSkip && (
          <QuietButton size="default" onClick={onSkip}>
            Something else
          </QuietButton>
        )}
      </div>
    </section>
  );
}
