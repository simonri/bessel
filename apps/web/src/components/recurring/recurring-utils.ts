import type {
  PriceChangeSchema,
  RecurringCadence,
  RecurringKind,
  RecurringSeriesSchema,
} from "@bessel/client";
import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { fromApiDate } from "@/lib/local-day";

export const CADENCE_LABELS: Record<RecurringCadence, string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Every quarter",
  yearly: "Yearly",
};

export const KIND_LABELS: Record<RecurringKind, string> = {
  bill: "Bill",
  subscription: "Subscription",
  income: "Income",
};

/** How far off a due day is, from `today` ("yyyy-mm-dd"): "Today", "Tomorrow", a weekday this week, else the date. */
export function dueLabel(day: Date, today: string): string {
  const due = fromApiDate(day);
  const days = differenceInCalendarDays(due, parseISO(today));
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7) return format(due, "EEEE");
  return format(due, "d MMM");
}

/** The same, to follow other words: "due today", "due Friday", "due 7 Nov". */
export function dueText(day: Date, today: string): string {
  const label = dueLabel(day, today);
  return `due ${label === "Today" || label === "Tomorrow" ? label.toLowerCase() : label}`;
}

export interface SeriesSections {
  out: RecurringSeriesSchema[];
  income: RecurringSeriesSchema[];
  ended: RecurringSeriesSchema[];
  dismissed: RecurringSeriesSchema[];
}

const byNextDue = (a: RecurringSeriesSchema, b: RecurringSeriesSchema) =>
  (a.next_date?.getTime() ?? 0) - (b.next_date?.getTime() ?? 0) ||
  a.name.localeCompare(b.name);

/** Running series, money out apart from income, soonest due first; then the ended and the dismissed, latest first. */
export function seriesSections(
  series: readonly RecurringSeriesSchema[],
): SeriesSections {
  const running = series.filter(
    (s) => s.decision !== "dismissed" && s.status !== "ended",
  );
  const income = (s: RecurringSeriesSchema) => s.kind === "income";
  return {
    out: running.filter((s) => !income(s)).sort(byNextDue),
    income: running.filter(income).sort(byNextDue),
    ended: series.filter(
      (s) => s.decision !== "dismissed" && s.status === "ended",
    ),
    dismissed: series.filter((s) => s.decision === "dismissed"),
  };
}

/** The latest price change, while it's news: within the last three payments' time. */
export function recentPriceChange(
  series: RecurringSeriesSchema,
): PriceChangeSchema | null {
  const latest = series.price_changes.at(-1);
  if (!latest) return null;
  const window = { weekly: 21, monthly: 92, quarterly: 275, yearly: 1100 }[
    series.cadence
  ];
  const age = differenceInCalendarDays(series.last_date, latest.date);
  return age <= window ? latest : null;
}
