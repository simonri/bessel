import type {
  AccountOverview,
  EventBrief,
  TaskSchema,
  UpcomingPayment,
} from "@bessel/client";
import { addDays, format, parseISO, subMonths, subYears } from "date-fns";
import type { CalendarEvent } from "@/components/calendar/calendar-types";
import { groupTasksByWhen } from "@/components/tasks/today-groups";
import { fromApiDate, wakingDay } from "@/lib/local-day";
import { parseDueDate } from "@/lib/task-format";

export interface TodayTasks {
  /** The one to do: what's already started, else the most pressing one due. */
  focus: TaskSchema | null;
  /** Everything else started, in review or due, most pressing first. */
  rest: TaskSchema[];
  /** Whether "Something else" has anything to offer. */
  hasOther: boolean;
}

/**
 * One task to start with, and the rest. `skipped` are the ones put off today:
 * they step back in the queue, and the first of them returns when all are.
 */
export function todayTasks(
  tasks: readonly TaskSchema[],
  now: Date,
  skipped: readonly string[] = [],
): TodayTasks {
  const groups = groupTasksByWhen([...tasks], now);
  const get = (key: string) => groups.find((g) => g.key === key)?.tasks ?? [];
  const due = [...get("overdue"), ...get("today")].sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
  );
  const queue = [...get("doing"), ...due];
  const focus =
    queue.find((task) => !skipped.includes(task.id)) ?? queue[0] ?? null;
  return {
    focus,
    rest: [...queue, ...get("review")].filter((task) => task !== focus),
    hasOther: queue.length > 1,
  };
}

export interface AgendaItem {
  id: string;
  /** "yyyy-MM-dd" */
  day: string;
  /** "HH:mm", for what has a time. */
  time: string | null;
  title: string;
  /** Set for a calendar event, to say who's coming. */
  calendarEventId?: string;
  bill?: {
    amount: number;
    currency: string;
    /** The account it's drawn from, when that can't cover it. */
    short: string | null;
  };
}

const AGENDA_DAYS = 7;
const dayKey = (date: Date) => format(date, "yyyy-MM-dd");

/** Names such as "ReliableSite", "Bredband2" or an invoice number: enough to tell that two titles are one thing. */
function namesIn(title: string): string[] {
  return (title.match(/[\p{L}\d]{5,}/gu) ?? []).filter((word) =>
    /\d|\p{Ll}\p{Lu}/u.test(word),
  );
}

/**
 * Bills due within the week, each with the account that can't cover it. Bills
 * from one account add up, in the order they're drawn.
 */
function weekBills(
  upcoming: readonly UpcomingPayment[],
  accounts: readonly AccountOverview[],
  inWeek: (day: string) => boolean,
): AgendaItem[] {
  const left = new Map(accounts.map((a) => [a.id, a.current_balance]));
  return upcoming
    .filter((p) => p.direction === "debit" && !p.late)
    .map((p) => ({ p, day: dayKey(fromApiDate(p.date)) }))
    .filter(({ day }) => inWeek(day))
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ p, day }) => {
      const account = accounts.find((a) => a.id === p.bank_account_id);
      const before = account && left.get(account.id);
      // A card runs on credit, and an unknown balance says nothing.
      const known =
        account &&
        account.subtype !== "credit_card" &&
        account.currency === p.currency &&
        typeof before === "number";
      if (known) left.set(account.id, before - p.amount);
      return {
        id: `bill-${p.key}-${day}`,
        day,
        time: null,
        title: p.name,
        bill: {
          amount: p.amount,
          currency: p.currency,
          short: known && before < p.amount ? account.name : null,
        },
      };
    });
}

/**
 * The week ahead in one list: the calendar, dates from Life, bills and tasks
 * due later. Nothing sensitive from Life unless allowed; a date that's already a task isn't
 * listed twice, nor are holidays and week numbers from calendars one can't
 * write to.
 */
export function weekAgenda({
  now,
  events,
  calendars,
  life,
  bills,
  accounts,
  tasks,
  showSensitive = false,
}: {
  now: Date;
  events: readonly CalendarEvent[];
  /** The ones to show. */
  calendars: ReadonlySet<string>;
  life: readonly EventBrief[];
  bills: readonly UpcomingPayment[];
  accounts: readonly AccountOverview[];
  tasks: readonly TaskSchema[];
  /** The user lets private events show here. */
  showSensitive?: boolean;
}): AgendaItem[] {
  const today = dayKey(wakingDay(now));
  const last = dayKey(addDays(parseISO(today), AGENDA_DAYS));
  const inWeek = (day: string) => day >= today && day <= last;

  const fromCalendar = events
    .filter(
      (e) =>
        calendars.has(e.calendarId) &&
        e.details.myResponse !== "declined" &&
        // The day an all-day event ends on is the first one without it.
        (e.allDay ? e.endDate > today : e.end > now),
    )
    .map((e) => ({
      id: `event-${e.id}`,
      day: e.allDay ? e.startDate : dayKey(e.start),
      time: e.allDay ? null : format(e.start, "HH:mm"),
      title: e.title || "(No title)",
      calendarEventId: e.id,
    }))
    // What began before today and is still on belongs to today, whose hours it doesn't start at.
    .map((item) =>
      item.day < today ? { ...item, day: today, time: null } : item,
    );

  const taskNames = new Set(tasks.flatMap((task) => namesIn(task.title)));
  const fromLife = life
    .filter(
      (e) =>
        (showSensitive || e.sensitivity === "normal") &&
        e.precision === "day" &&
        !namesIn(e.title).some((name) => taskNames.has(name)),
    )
    .map((e) => ({
      id: `life-${e.id}`,
      day: dayKey(fromApiDate(e.happened_on)),
      time: null,
      title: e.title,
    }));

  const dueLater = tasks
    .filter((task) => task.due_date && task.status === "todo")
    .map((task) => ({
      id: `task-${task.id}`,
      day: dayKey(parseDueDate(task.due_date as Date)),
      time: null,
      title: task.title,
    }))
    .filter(({ day }) => day > today);

  return [
    ...fromCalendar,
    ...fromLife,
    ...dueLater,
    ...weekBills(bills, accounts, inWeek),
  ]
    .filter(({ day }) => inWeek(day))
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        (a.time ?? "").localeCompare(b.time ?? ""),
    );
}

const YEARS_BACK = 20;
const MONTHS_BACK = [6, 3, 1];

export interface Memory {
  when: string;
  event: EventBrief;
}

/** Something worth remembering that happened on this very day, years or some months ago; the longest ago first. */
export function memoryOfTheDay(
  life: readonly EventBrief[],
  now: Date,
  showSensitive = false,
): Memory | null {
  const byDay = new Map<string, EventBrief>();
  for (const event of life) {
    if (
      event.kind !== "event" ||
      event.precision !== "day" ||
      event.approximate ||
      event.importance < 3 ||
      (!showSensitive && event.sensitivity !== "normal")
    )
      continue;
    const day = dayKey(fromApiDate(event.happened_on));
    const other = byDay.get(day);
    if (!other || event.importance > other.importance) byDay.set(day, event);
  }
  const times = [
    ...Array.from({ length: YEARS_BACK }, (_, i) => YEARS_BACK - i).map(
      (years) => ({
        day: dayKey(subYears(now, years)),
        when: years === 1 ? "A year ago today" : `${years} years ago today`,
      }),
    ),
    ...MONTHS_BACK.map((months) => ({
      day: dayKey(subMonths(now, months)),
      when: months === 1 ? "A month ago today" : `${months} months ago today`,
    })),
  ];
  for (const { day, when } of times) {
    const event = byDay.get(day);
    if (event) return { when, event };
  }
  return null;
}
