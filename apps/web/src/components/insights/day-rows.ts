import type { DayPeriod, DayPeriodKind } from "@bessel/client";
import { addDays, differenceInCalendarDays, format } from "date-fns";
import { localDayBounds } from "@/routes/_app/-activity-utils";

export const MINUTES_IN_DAY = 24 * 60;

/** In the order they are listed. */
export const KINDS: readonly DayPeriodKind[] = [
  "computer",
  "sleep",
  "call",
  "workout",
];

export const KIND_META: Record<DayPeriodKind, { title: string; hue: number }> =
  {
    computer: { title: "Computer", hue: 235 },
    sleep: { title: "Sleep", hue: 295 },
    call: { title: "Calls", hue: 85 },
    workout: { title: "Workouts", hue: 20 },
  };

export interface DayBlock {
  kind: DayPeriodKind;
  startTs: number;
  endTs: number;
  /** Minutes past midnight on the clock, so every row has the same hours even when the clocks change. */
  from: number;
  to: number;
}

export interface DayRow {
  date: Date;
  blocks: DayBlock[];
}

function clockMinutes(ts: number): number {
  const at = new Date(ts * 1000);
  return at.getHours() * 60 + at.getMinutes() + at.getSeconds() / 60;
}

/** One row a day up to and with `today`, from the first day anything was recorded and at most `days` of them. */
export function dayRows(
  periods: readonly DayPeriod[],
  today: Date,
  days: number,
): DayRow[] {
  const rows: DayRow[] = [];
  let next = 0;
  for (let back = days - 1; back >= 0; back--) {
    const date = addDays(today, -back);
    const [dayStart, dayEnd] = localDayBounds(date);
    const blocks: DayBlock[] = [];
    while (next < periods.length && periods[next].end_ts <= dayStart) next++;
    for (let i = next; i < periods.length; i++) {
      const period = periods[i];
      if (period.start_ts >= dayEnd) break;
      const startTs = Math.max(period.start_ts, dayStart);
      const endTs = Math.min(period.end_ts, dayEnd);
      const from = clockMinutes(startTs);
      const to = endTs === dayEnd ? MINUTES_IN_DAY : clockMinutes(endTs);
      blocks.push({ kind: period.kind, startTs, endTs, from, to });
    }
    if (rows.length > 0 || blocks.length > 0) rows.push({ date, blocks });
  }
  return rows;
}

export function blockAt(row: DayRow, minute: number): DayBlock | null {
  return row.blocks.find((b) => b.from <= minute && minute < b.to) ?? null;
}

export interface KindSummary {
  kind: DayPeriodKind;
  /** A day, over the days that have any. Today isn't over, so it doesn't count. */
  averageSecs: number | null;
  /** The last day it was recorded, when that is over a week ago. */
  quietSince: Date | null;
}

const QUIET_AFTER_DAYS = 7;

export function summarizeKinds(
  rows: readonly DayRow[],
  today: Date,
): KindSummary[] {
  return KINDS.map((kind) => {
    const recorded = rows
      .map(({ date, blocks }) => ({
        date,
        secs: blocks
          .filter((b) => b.kind === kind)
          .reduce((sum, b) => sum + b.endTs - b.startTs, 0),
      }))
      .filter(({ secs }) => secs > 0);
    const whole = recorded.filter(
      ({ date }) => differenceInCalendarDays(today, date) > 0,
    );
    const last = recorded.at(-1)?.date ?? null;
    const isQuiet =
      last !== null && differenceInCalendarDays(today, last) > QUIET_AFTER_DAYS;
    return {
      kind,
      averageSecs:
        whole.length > 0
          ? whole.reduce((sum, { secs }) => sum + secs, 0) / whole.length
          : null,
      quietSince: isQuiet ? last : null,
    };
  });
}

/** The blocks of one kind as a single shape: a year is thousands of them. */
export function kindPath(
  rows: readonly DayRow[],
  kind: DayPeriodKind,
  rowHeight: number,
  gap: number,
): string {
  let path = "";
  for (const [i, { blocks }] of rows.entries())
    for (const b of blocks)
      if (b.kind === kind && b.to > b.from)
        path += `M${b.from.toFixed(1)} ${i * rowHeight}H${b.to.toFixed(1)}v${rowHeight - gap}H${b.from.toFixed(1)}z`;
  return path;
}

/** The rows that say which day they are: one a week, or the first of each month when rows are thin. */
export function rowLabels(
  rows: readonly DayRow[],
  by: "week" | "month",
): { row: number; text: string }[] {
  return rows.flatMap(({ date }, row) => {
    if (by === "month")
      return date.getDate() === 1 ? [{ row, text: format(date, "MMM") }] : [];
    return row % 7 === 0 ? [{ row, text: format(date, "d MMM") }] : [];
  });
}
