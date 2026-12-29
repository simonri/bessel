import type { TaskSchema, TaskUpdate } from "@bessel/client";
import { type FormEvent, useState } from "react";
import { PrimaryButton, QuietButton, TextInput } from "@/components/ui-kit";

/** Why Claude gave the task back: answer and it goes on, or keep the task. */
export function ReturnedNote({
  task,
  onUpdate,
}: {
  task: TaskSchema;
  onUpdate: (body: TaskUpdate) => void;
}) {
  const [answer, setAnswer] = useState("");
  const reason = task.returned_reason;
  if (!reason) return null;
  const giveBack = (e: FormEvent) => {
    e.preventDefault();
    const said = answer.trim();
    const notes = [task.description?.trim(), said && `${reason}\n${said}`];
    onUpdate({
      assignee: "claude",
      ...(said ? { description: notes.filter(Boolean).join("\n\n") } : {}),
    });
  };
  return (
    <form
      onSubmit={giveBack}
      className="flex flex-col gap-2.5 rounded-lg bg-white/[0.06] p-3 text-13"
    >
      <div>
        <p className="font-medium text-strong">Claude gave this back</p>
        <p className="mt-1 wrap-break-word text-normal">{reason}</p>
      </div>
      <TextInput
        aria-label="Answer Claude"
        placeholder="Answer, or say what to do instead"
        value={answer}
        maxLength={2000}
        onChange={(e) => setAnswer(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-1">
        <PrimaryButton type="submit" size="sm">
          Give it to Claude again
        </PrimaryButton>
        <QuietButton onClick={() => onUpdate({ assignee: "me" })}>
          I'll do it
        </QuietButton>
      </div>
    </form>
  );
}
