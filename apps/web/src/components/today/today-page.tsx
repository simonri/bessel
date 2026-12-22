import { listTasksOptions, type TaskSchema, TaskStatus } from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { useEffect, useState } from "react";
import { useOpenPage } from "@/components/open-page-context";
import { TaskDetailDialogController } from "@/components/task-detail-dialog";
import { NewTaskButton } from "@/components/tasks/new-task-button";
import { TaskRow } from "@/components/tasks/task-row";
import { PageHeader, QuietButton } from "@/components/ui-kit";
import { useTaskStatusActions } from "@/hooks/use-task-status-actions";
import { client } from "@/lib/client";
import { userStorage } from "@/lib/user-storage";
import { AgendaBlock } from "./agenda-block";
import { Block, CARD } from "./block";
import { CaptureBlock } from "./capture-block";
import { FocusCard } from "./focus-card";
import { AddTaskButton, GetStartedCard, useGetStarted } from "./get-started";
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
  const { data } = useQuery(
    listTasksOptions({
      client,
      query: {
        page: 1,
        limit: 100,
        status: [TaskStatus.TODO, TaskStatus.IN_PROGRESS, TaskStatus.IN_REVIEW],
        sorting: ["position" as "-created_at"],
      },
    }),
  );
  return data?.items;
}

const REST_SHOWN = 4;

/** One task to start with, and the others below it, out of the way. */
export function TasksPart({
  now,
  tasks,
}: {
  now: Date;
  tasks: TaskSchema[] | undefined;
}) {
  const actions = useTaskStatusActions();
  const openPage = useOpenPage();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const skipped = useSkipped(format(now, "yyyy-MM-dd"));
  const onboarding = useGetStarted().shown;
  if (!tasks) return null;
  const { focus, rest, hasOther } = todayTasks(tasks, now, skipped.ids);
  const more = rest.length - REST_SHOWN;

  const skip = (task: TaskSchema) => {
    const ids = [...skipped.ids, task.id];
    // Once round and nothing left: start over from the top.
    const { focus: next } = todayTasks(tasks, now, ids);
    skipped.save(next && ids.includes(next.id) ? [] : ids);
  };

  return (
    <>
      {focus && (
        <FocusCard
          key={focus.id}
          task={focus}
          onOpen={() => setSelectedId(focus.id)}
          onStart={() => actions.start(focus)}
          onComplete={() => actions.complete(focus)}
          onSkip={hasOther ? () => skip(focus) : undefined}
        />
      )}
      <Block
        title={focus ? "Then" : "Tasks"}
        page="tasks"
        action={tasks.length > 0 ? <NewTaskButton /> : undefined}
      >
        {tasks.length === 0 ? (
          <div className="flex items-center justify-between gap-3">
            <p className="text-13 text-white/45">No open tasks.</p>
            {!onboarding && <AddTaskButton>Add a task</AddTaskButton>}
          </div>
        ) : rest.length === 0 ? (
          <p className="text-13 text-white/45">
            {focus
              ? "Nothing else is due today."
              : "Nothing due today. Pick something from your tasks when you're ready."}
          </p>
        ) : (
          <div className="-mx-2.5 flex flex-col">
            {rest.slice(0, REST_SHOWN).map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                onSelect={() => setSelectedId(task.id)}
                onComplete={() => actions.complete(task)}
              />
            ))}
            {more > 0 && (
              <QuietButton
                className="self-start"
                onClick={() => openPage("tasks")}
              >
                {more} more
              </QuietButton>
            )}
          </div>
        )}
      </Block>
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <PageHeader title={format(now, "EEEE d MMMM")} />
      <GetStartedCard className={CARD} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <TasksPart now={now} tasks={tasks} />
          <AgendaBlock now={now} tasks={tasks ?? []} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <SessionsBlock />
          <MoneyBlock now={now} />
          <CaptureBlock />
        </div>
      </div>
    </div>
  );
}
