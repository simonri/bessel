import {
  getDailyFocusOptions,
  getDailyFocusQueryKey,
  listTasksOptions,
  type TaskSchema,
  TaskStatus,
  updateDailyFocusMutation,
} from "@bessel/client";
import { ROW_STYLE } from "@bessel/ui/lib/control-style";
import { cn } from "@bessel/ui/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useOpenPage } from "@/components/open-page-context";
import { TaskDetailDialogController } from "@/components/task-detail-dialog";
import { NewTaskButton } from "@/components/tasks/new-task-button";
import { TaskRow } from "@/components/tasks/task-row";
import { CardList, PageHeader, QuietButton } from "@/components/ui-kit";
import { useTaskStatusActions } from "@/hooks/use-task-status-actions";
import { client } from "@/lib/client";
import { apiDate, localIsoDay, wakingDay } from "@/lib/local-day";
import { userStorage } from "@/lib/user-storage";
import { AgendaBlock } from "./agenda-block";
import { Block } from "./block";
import { BriefingCard, useBriefing } from "./briefing-block";
import { FocusCard } from "./focus-card";
import { AddTaskButton, GetStartedCard, useGetStarted } from "./get-started";
import { LookupsBlock } from "./lookups-block";
import { MemoryBlock } from "./memory-block";
import { MoodBlock, useMood } from "./mood-block";
import { PreparedBlock } from "./prepared-block";
import { QuestionsBlock } from "./questions-block";
import { MoneyBlock, SessionsBlock } from "./side-blocks";
import { todayTasks } from "./today-summary";

/** Re-renders every minute so what's over drops off. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Today stays open for hours while Claude and the phone change things behind it. */
const KEEP_FRESH = {
  refetchInterval: 5 * 60_000,
  refetchOnWindowFocus: "always",
} as const;

const SKIPPED_KEY = "bessel:todaySkipped";

/** Tasks put off with "Something else", forgotten the next day. */
function useSkipped(day: string) {
  const [skipped, setSkipped] = useState<{ day: string; ids: string[] }>(() => {
    try {
      const saved = JSON.parse(userStorage.getItem(SKIPPED_KEY) ?? "null");
      if (typeof saved?.day === "string" && Array.isArray(saved.ids))
        return saved;
    } catch {}
    return { day, ids: [] };
  });
  const ids = skipped.day === day ? skipped.ids : [];
  const save = (next: string[]) => {
    const value = { day, ids: next };
    setSkipped(value);
    userStorage.setItem(SKIPPED_KEY, JSON.stringify(value));
  };
  return { ids, save };
}

function useOpenTasks(): TaskSchema[] | undefined {
  const { data } = useQuery({
    ...listTasksOptions({
      client,
      query: {
        page: 1,
        limit: 100,
        status: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW],
        sorting: ["position" as "-created_at"],
      },
    }),
    ...KEEP_FRESH,
  });
  return data?.items;
}

/** The one thing Claude chose for the day, until it's done. */
function useChosenFocus(day: string) {
  const queryClient = useQueryClient();
  const options = { client, query: { day: apiDate(day) } };
  const { data } = useQuery({
    ...getDailyFocusOptions(options),
    ...KEEP_FRESH,
  });
  const update = useMutation({
    ...updateDailyFocusMutation({ client }),
    onSuccess: (focus) =>
      queryClient.setQueryData(getDailyFocusQueryKey(options), { focus }),
    onError: () => toast.error("Couldn't save it"),
  });
  const focus = data?.focus;
  return {
    // Moved or let go on the phone, it is dealt with.
    chosen: focus?.state === "open" ? focus : null,
    done: focus?.done ? focus : null,
    finish: (id: string, answer?: string) =>
      update.mutate({
        path: { focus_id: id },
        body: { state: "done", answer },
      }),
  };
}

const CHEERS = [
  "That was the one that mattered. The rest is a bonus.",
  "Off your mind. Go enjoy something.",
  "Nicely done. Tomorrow's you says thanks.",
  "That's the day's work, really.",
];

const REST_SHOWN = 4;

/** One task to start with, and the others below it, out of the way. */
export function TasksPart({
  now,
  tasks,
}: {
  now: Date;
  tasks: TaskSchema[] | undefined;
}) {
  const day = localIsoDay(wakingDay(now));
  const actions = useTaskStatusActions();
  const openPage = useOpenPage();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const skipped = useSkipped(day);
  const onboarding = useGetStarted().shown;
  const mood = useMood(now);
  const [showRest, setShowRest] = useState(false);
  // On a heavy day one thing is enough, and the rest is out of sight until asked for.
  const goEasy = mood !== null && mood.mood !== "energetic" && !showRest;
  const { chosen, done, finish } = useChosenFocus(day);
  const briefing = useBriefing(day);
  if (!tasks) return null;
  const today = todayTasks(tasks, now, skipped.ids);
  const { hasOther } = today;
  const byClaude = chosen && !skipped.ids.includes(chosen.id) ? chosen : null;
  const focus = byClaude
    ? (tasks.find((task) => task.id === byClaude.task_id) ?? null)
    : today.focus;
  const costly = briefing.items.filter(
    (item) => !focus || item.task_id !== focus.id,
  );
  const rest = [
    ...(byClaude && today.focus ? [today.focus] : []),
    ...today.rest,
  ].filter(
    (task) =>
      task.id !== focus?.id && !costly.some((item) => item.task_id === task.id),
  );
  const more = rest.length - REST_SHOWN;

  const skip = (...put: string[]) => {
    const ids = [...skipped.ids, ...put];
    // Once round and nothing left: start over from the top.
    const { focus: next } = todayTasks(tasks, now, ids);
    skipped.save(next && ids.includes(next.id) ? [] : ids);
  };

  return (
    <>
      {done && (
        <p className="text-13 text-soft">
          <span className="text-success">{done.title}</span> - done.{" "}
          {CHEERS[now.getDate() % CHEERS.length]}
        </p>
      )}
      {(byClaude || focus) && (
        <FocusCard
          key={byClaude?.id ?? focus?.id}
          title={byClaude?.title ?? focus?.title ?? ""}
          why={byClaude?.why}
          url={byClaude?.url}
          asks={byClaude?.asks}
          answer={byClaude?.answer}
          onAnswer={(answer) => {
            if (!byClaude) return;
            finish(byClaude.id, answer);
            if (focus) actions.complete(focus);
          }}
          task={focus}
          onOpen={focus ? () => setSelectedId(focus.id) : undefined}
          onStart={focus ? () => actions.start(focus) : undefined}
          onComplete={() => {
            // Claude's pick is done when its task is, and open again when that is undone.
            if (focus) actions.complete(focus);
            else if (byClaude) finish(byClaude.id);
          }}
          onSkip={
            byClaude
              ? () =>
                  skip(byClaude.id, ...(focus && hasOther ? [focus.id] : []))
              : focus && hasOther
                ? () => skip(focus.id)
                : undefined
          }
        />
      )}
      <BriefingCard
        items={costly}
        closing={briefing.closing}
        pending={briefing.pending}
        onSettle={briefing.settle}
        onOpenTask={setSelectedId}
      />
      {goEasy && (byClaude || focus) ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-13 text-soft">
            That one is enough today, or nothing at all.
          </p>
          {rest.length > 0 && (
            <QuietButton className="-mr-2.5" onClick={() => setShowRest(true)}>
              Show the other {rest.length}
            </QuietButton>
          )}
        </div>
      ) : (
        <Block
          title={byClaude || focus ? "Then" : "Tasks"}
          page="tasks"
          action={tasks.length > 0 ? <NewTaskButton /> : undefined}
        >
          {tasks.length === 0 ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-13 text-muted">No open tasks.</p>
              {!onboarding && <AddTaskButton>Add a task</AddTaskButton>}
            </div>
          ) : rest.length === 0 ? (
            <p className="text-13 text-muted">
              {byClaude || focus
                ? "Nothing else is due. A good day to do something you like."
                : "Nothing due today. Pick something from your tasks when you're ready."}
            </p>
          ) : (
            <CardList as="div">
              {rest.slice(0, REST_SHOWN).map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  onSelect={() => setSelectedId(task.id)}
                  onComplete={() => actions.complete(task)}
                />
              ))}
              {more > 0 && (
                <button
                  type="button"
                  className={cn(ROW_STYLE, "text-soft")}
                  onClick={() => openPage("tasks")}
                >
                  {more} more in Tasks
                </button>
              )}
            </CardList>
          )}
        </Block>
      )}
      <TaskDetailDialogController
        taskId={selectedId}
        onOpenChange={(open) => !open && setSelectedId(null)}
      />
    </>
  );
}

/**
 * What to do, then what's coming: one task to start with, the week's dates
 * from every page in one list, and beside them only what may need an answer.
 */
export function TodayPage() {
  const now = useMinuteClock();
  const tasks = useOpenTasks();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeader title={format(wakingDay(now), "EEEE d MMMM")} />
      <div className="flex flex-col gap-3">
        <GetStartedCard />
        <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-3">
            <TasksPart now={now} tasks={tasks} />
            <LookupsBlock />
            <PreparedBlock />
            <AgendaBlock now={now} tasks={tasks ?? []} />
          </div>
          <div className="flex min-w-0 flex-col gap-3">
            <MoodBlock now={now} />
            <QuestionsBlock />
            <SessionsBlock />
            <MoneyBlock now={now} />
            <MemoryBlock now={now} />
          </div>
        </div>
      </div>
    </div>
  );
}
