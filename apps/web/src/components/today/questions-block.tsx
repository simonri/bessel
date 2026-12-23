import {
  answerQuestionMutation,
  listOpenQuestionsOptions,
  listOpenQuestionsQueryKey,
  type QuestionSchema,
  skipQuestionMutation,
} from "@bessel/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import {
  Card,
  PrimaryButton,
  QuietButton,
  SoftButton,
  TextInput,
} from "@/components/ui-kit";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";
import { cn } from "@/lib/utils";

function QuestionCard({
  question,
  left,
  pending,
  onAnswer,
  onSkip,
}: {
  question: QuestionSchema;
  /** How many more wait behind it. */
  left: number;
  pending: boolean;
  onAnswer: (answer: { chosen: string[]; note: string | null }) => void;
  onSkip: () => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [writing, setWriting] = useState(question.options.length === 0);
  const [note, setNote] = useState("");
  const idea = question.kind === "idea";
  const pick = (option: string) => {
    if (!question.multiple && !writing) {
      onAnswer({ chosen: [option], note: null });
      return;
    }
    setChosen((all) =>
      all.includes(option)
        ? all.filter((o) => o !== option)
        : question.multiple
          ? [...all, option]
          : [option],
    );
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onAnswer({ chosen, note: note.trim() || null });
  };
  return (
    <Card
      title={idea ? "An idea" : "A question"}
      action={
        left > 0 && <span className="type-caption text-muted">{left} more</span>
      }
    >
      <div className="mb-3">
        <p className="text-15 font-medium text-strong">{question.text}</p>
        {question.why && (
          <p className="mt-1 text-13 text-muted">{question.why}</p>
        )}
      </div>
      <form onSubmit={submit} className="flex flex-col gap-3">
        {question.options.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {question.options.map((option) => (
              <SoftButton
                key={option}
                size="default"
                wraps
                disabled={pending}
                aria-pressed={
                  question.multiple || writing
                    ? chosen.includes(option)
                    : undefined
                }
                onClick={() => pick(option)}
                className={cn(
                  chosen.includes(option) &&
                    "bg-primary-500/15 text-primary-200 hover:bg-primary-500/20",
                )}
              >
                {option}
              </SoftButton>
            ))}
          </div>
        )}
        {writing && (
          <TextInput
            aria-label="Your own answer"
            placeholder="In your own words"
            value={note}
            maxLength={2000}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
        <div className="flex flex-wrap items-center gap-1">
          {(writing || question.multiple) && (
            <PrimaryButton
              type="submit"
              size="sm"
              disabled={pending || (chosen.length === 0 && !note.trim())}
            >
              Send answer
            </PrimaryButton>
          )}
          {!writing && (
            <QuietButton onClick={() => setWriting(true)}>
              Write my own answer
            </QuietButton>
          )}
          <QuietButton
            className="-mr-2.5 ml-auto"
            disabled={pending}
            onClick={onSkip}
          >
            {idea ? "Don't suggest this" : "Don't ask again"}
          </QuietButton>
        </div>
      </form>
    </Card>
  );
}

/** What Claude wonders or suggests, one at a time, answered with a click. */
export function QuestionsBlock() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    ...listOpenQuestionsOptions({ client }),
    refetchOnWindowFocus: true,
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: listOpenQuestionsQueryKey({ client }),
    });
  const failed = (error: unknown) =>
    toast.error(errorDetail(error, "Couldn't save your answer"));
  const answer = useMutation({
    ...answerQuestionMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const skip = useMutation({
    ...skipQuestionMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const questions = data?.questions ?? [];
  const [question] = questions;
  if (!question) return null;
  const path = { question_id: question.id };
  return (
    <QuestionCard
      key={question.id}
      question={question}
      left={questions.length - 1}
      pending={answer.isPending || skip.isPending}
      onAnswer={(body) => answer.mutate({ path, body })}
      onSkip={() => skip.mutate({ path })}
    />
  );
}
