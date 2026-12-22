import {
  getContactRemindersOptions,
  listCalendarAccountsOptions,
  listCalendarEventsOptions,
  listTasksOptions,
  type TaskSchema,
  TaskStatus,
} from "@bessel/client";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Play } from "lucide-react";
import { useEffect, useState } from "react";
import type { TimedCalendarEvent } from "@/components/calendar/calendar-types";
import {
  toCalendarEvent,
  useCalendarAccounts,
} from "@/components/calendar/use-calendar-data";
import { describeDate, upcomingDay } from "@/components/contacts/contact-meta";
import {
  FollowUpList,
  useHasFollowUps,
} from "@/components/contacts/follow-ups";
import { MeetingBrief } from "@/components/contacts/meeting-brief";
import { useOpenSettings } from "@/components/settings-dialog";
import { TaskDetailDialogController } from "@/components/task-detail-dialog";
import { NewTaskButton } from "@/components/tasks/new-task-button";
import { TaskRow } from "@/components/tasks/task-row";
import { PageHeader, SoftButton } from "@/components/ui-kit";
import { useTaskStatusActions } from "@/hooks/use-task-status-actions";
import { client } from "@/lib/client";
import { useLocalDay } from "@/lib/local-day";
import { Block, CARD } from "./block";
import { AddTaskButton, GetStartedCard, useGetStarted } from "./get-started";
import { DayBlock, LifeBlock, MoneyBlock, SessionsBlock } from "./side-blocks";
import { countdown, nextEvent, todayTasks } from "./today-summary";

const UPCOMING_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/** Re-renders every minute so countdowns stay current. */
function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Calendars the user hid in the calendar; the events API still lists them. */
function useHiddenCalendarIds(): ReadonlySet<string> {
  const { data } = useQuery(listCalendarAccountsOptions({ client }));
  return new Set(
    (data?.accounts ?? []).flatMap((a) =>
      a.calendars.filter((c) => c.hidden).map((c) => c.id),
    ),
  );
}

function useUpcomingEvents(now: Date) {
  const startTs = Math.floor(now.getTime() / 1000) - 12 * 60 * 60;
  const endTs = Math.floor((now.getTime() + UPCOMING_WINDOW_MS) / 1000);
  // Rounded to the hour so the query key (and the request) stays stable
  // while the minute clock ticks.
  const hour = 3600;
  const { data } = useQuery(
    listCalendarEventsOptions({
      client,
      query: {
        start_ts: Math.floor(startTs / hour) * hour,
        end_ts: Math.ceil(endTs / hour) * hour,
      },
    }),
  );
  return (data?.events ?? [])
    .map(toCalendarEvent)
    .filter((e): e is TimedCalendarEvent => e !== null && !e.allDay);
}

export function NextUp({ now }: { now: Date }) {
  const events = useUpcomingEvents(now);
  const hiddenCalendarIds = useHiddenCalendarIds();
  const next = nextEvent(events, now, hiddenCalendarIds);
  const { accounts, isLoading } = useCalendarAccounts();
  const openSettings = useOpenSettings();
  // The get started card above already offers to connect one.
  const onboarding = useGetStarted().shown;
  return (
    <Block title="Next up" page="calendar">
      {next ? (
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-15 font-medium text-white/90">
              {next.event.title || "(No title)"}
            </p>
            <p className="mt-0.5 text-12 text-white/50">
              {format(next.event.start, "EEE HH:mm")} -{" "}
              {format(next.event.end, "HH:mm")}
              {next.event.details.location
                ? ` - ${next.event.details.location}`
                : ""}
            </p>
            <MeetingBrief eventId={next.event.id} />
          </div>
          <span className="shrink-0 text-13 font-medium tabular-nums text-primary-300">
            {next.ongoing
              ? `now, until ${format(next.event.end, "HH:mm")}`
              : countdown(now, next.event.start)}
          </span>
        </div>
      ) : !isLoading && accounts.length === 0 ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-13 text-white/45">No calendar connected yet.</p>
          {!onboarding && (
            <SoftButton onClick={() => openSettings("integrations", "add")}>
              Connect a calendar
            </SoftButton>
          )}
        </div>
      ) : (
        <p className="text-13 text-white/45">
          Nothing on your calendar for the next two days.
        </p>
      )}
    </Block>
  );
}

function TaskList({
  label,
  tasks,
  onSelect,
  onComplete,
  onStart,
}: {
  label: string;
  tasks: TaskSchema[];
  onSelect: (task: TaskSchema) => void;
  onComplete: (task: TaskSchema) => void;
  onStart?: (task: TaskSchema) => void;
}) {
  if (tasks.length === 0) return null;
  return (
    <div>
      <p className="px-2.5 pb-1 type-section text-white/40">{label}</p>
      {tasks.map((task) => (
        <div key={task.id} className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <TaskRow
              task={task}
              onSelect={() => onSelect(task)}
              onComplete={() => onComplete(task)}
            />
          </div>
          {onStart && (
            <SoftButton onClick={() => onStart(task)} title="Start">
              <Play />
              Start
            </SoftButton>
          )}
        </div>
      ))}
    </div>
  );
}

const DUE_SHOWN = 8;

export function TasksBlock({ now }: { now: Date }) {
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
  const actions = useTaskStatusActions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { doing, inReview, due, moreDue } = todayTasks(
    data?.items ?? [],
    now,
    DUE_SHOWN,
  );
  const select = (task: TaskSchema) => setSelectedId(task.id);
  const empty = doing.length + inReview.length + due.length === 0;
  const onboarding = useGetStarted().shown;

  return (
    <Block
      title="Tasks"
      page="tasks"
      action={data?.items.length ? <NewTaskButton /> : undefined}
    >
      {data?.items.length === 0 ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-13 text-white/45">No open tasks.</p>
          {!onboarding && <AddTaskButton>Add a task</AddTaskButton>}
        </div>
      ) : empty ? (
        <p className="text-13 text-white/45">
          Nothing due today. Pick something from your tasks when you're ready.
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <TaskList
            label="Doing"
            tasks={doing}
            onSelect={select}
            onComplete={actions.complete}
          />
          <TaskList
            label="In review"
            tasks={inReview}
            onSelect={select}
            onComplete={actions.complete}
          />
          <TaskList
            label="To do today"
            tasks={due}
            onSelect={select}
            onComplete={actions.complete}
            onStart={actions.start}
          />
          {moreDue > 0 && (
            <p className="px-2.5 text-12 text-white/40">
              And {moreDue} more due today or earlier.
            </p>
          )}
        </div>
      )}
      <TaskDetailDialogController
        taskId={selectedId}
        onOpenChange={(open) => !open && setSelectedId(null)}
      />
    </Block>
  );
}

/** Follow-ups from the calendar and birthdays or other dates this week; hidden when there are none. */
export function PeopleBlock() {
  const today = useLocalDay();
  const { data } = useQuery(
    getContactRemindersOptions({ client, query: { days: 7 } }),
  );
  const hasFollowUps = useHasFollowUps();
  if (!hasFollowUps && !data?.dates.length) return null;
  return (
    <Block title="People" page="contacts">
      <div className="flex flex-col gap-3">
        <FollowUpList />
        {!!data?.dates.length && (
          <ul aria-label="Coming up" className="flex flex-col gap-1.5">
            {data.dates.map((d) => (
              <li
                key={`${d.contact.id}-${d.label}`}
                className="flex items-center justify-between gap-3 text-13"
              >
                <span className="min-w-0 truncate text-white/85">
                  {d.contact.display_name}
                  <span className="text-white/40">
                    {" - "}
                    {describeDate(d.label, d.years)}
                  </span>
                </span>
                <span className="shrink-0 text-12 text-primary-300">
                  {upcomingDay(d.on, today)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Block>
  );
}

/** Doing first, then what's around it: money, sessions and life in a column of their own. */
export function TodayPage() {
  const now = useMinuteClock();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <PageHeader title={format(now, "EEEE d MMMM")} />
      <GetStartedCard className={CARD} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <TasksBlock now={now} />
          <NextUp now={now} />
          <PeopleBlock />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <SessionsBlock />
          <MoneyBlock now={now} />
          <LifeBlock />
          <DayBlock now={now} />
        </div>
      </div>
    </div>
  );
}
