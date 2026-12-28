import type { TaskSchema } from "@bessel/client";
import { Check, ExternalLink, Phone, Play } from "lucide-react";
import { type FormEvent, useState } from "react";
import { TaskMeta } from "@/components/tasks/task-row";
import {
  Card,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";

/** The one thing to do now, big enough to be the first thing read. */
export function FocusCard({
  title,
  why,
  url,
  asks,
  answer,
  onAnswer,
  task,
  onOpen,
  onStart,
  onComplete,
  onTomorrow,
  onLetGo,
  pending = false,
}: {
  title: string;
  /** Why this one today, when Claude chose it. */
  why?: string | null;
  /** Where it's done: a web page or a number to call. */
  url?: string | null;
  /** What to write, when writing it is all there is to do. */
  asks?: string | null;
  /** What was written before it was taken back. */
  answer?: string | null;
  onAnswer?: (answer: string) => void;
  /** The task behind it; what Claude chose may not be one. */
  task: TaskSchema | null;
  onOpen?: () => void;
  onStart?: () => void;
  onComplete: () => void;
  onTomorrow: () => void;
  /** Absent when a task is behind it: that is let go in Tasks. */
  onLetGo?: () => void;
  pending?: boolean;
}) {
  const started = task?.status === "in_progress";
  const [text, setText] = useState(answer ?? "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onAnswer?.(text.trim());
  };
  return (
    <Card
      label={started ? "Doing now" : "Start here"}
      className="flex flex-col gap-3"
    >
      <p className="type-label text-primary-300">
        {started ? "Doing now" : "Start here"}
      </p>
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        className="self-start text-left type-title wrap-anywhere text-strong transition-colors duration-150 hover:text-strong"
      >
        {title}
      </button>
      {why && (
        <p className="max-w-prose text-13 leading-relaxed wrap-anywhere text-soft">
          {why}
        </p>
      )}
      {task && <TaskMeta task={task} />}
      {asks && onAnswer && (
        <form onSubmit={submit} className="flex flex-wrap gap-2">
          <TextInput
            aria-label={asks}
            placeholder={asks}
            className="min-w-0 basis-64 grow"
            value={text}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
          />
          <SoftButton type="submit" size="default" disabled={!text.trim()}>
            Save
          </SoftButton>
        </form>
      )}
      {url && (
        <SoftButton
          wraps
          size="default"
          className="self-start"
          onClick={() => window.open(url, "_blank", "noopener")}
        >
          {url.startsWith("tel:") ? <Phone /> : <ExternalLink />}
          {url.startsWith("tel:")
            ? `Call ${url.slice(4)}`
            : `Open ${new URL(url).hostname.replace(/^www\./, "")}`}
        </SoftButton>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {started || !onStart ? (
          <PrimaryButton onClick={onComplete}>
            <Check />
            Mark as done
          </PrimaryButton>
        ) : (
          <>
            <PrimaryButton onClick={onStart}>
              <Play />
              Start task
            </PrimaryButton>
            <SoftButton size="default" onClick={onComplete}>
              <Check />
              Mark as done
            </SoftButton>
          </>
        )}
        <QuietButton size="default" disabled={pending} onClick={onTomorrow}>
          Move to tomorrow
        </QuietButton>
        {onLetGo && (
          <QuietButton size="default" disabled={pending} onClick={onLetGo}>
            Let it go
          </QuietButton>
        )}
      </div>
    </Card>
  );
}
