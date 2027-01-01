import type { DayPeriod } from "@bessel/client";
import { describe, expect, it } from "vitest";
import {
  blockAt,
  dayRows,
  kindPath,
  rowLabels,
  summarizeKinds,
} from "./day-rows";

const ts = (text: string) => new Date(text).getTime() / 1000;
const period = (
  kind: DayPeriod["kind"],
  start: string,
  end: string,
): DayPeriod => ({ kind, start_ts: ts(start), end_ts: ts(end) });
const TODAY = new Date(2026, 6, 10);

describe("dayRows", () => {
  it("splits what goes past midnight between the two days", () => {
    const rows = dayRows(
      [period("sleep", "2026-07-08T23:00", "2026-07-09T07:30")],
      TODAY,
      3,
    );
    expect(
      rows.map((r) => [
        r.date.getDate(),
        r.blocks.map((b) => [b.from, b.to, b.endTs - b.startTs]),
      ]),
    ).toEqual([
      [8, [[1380, 1440, 3600]]],
      [9, [[0, 450, 7.5 * 3600]]],
      [10, []],
    ]);
  });

  it("starts at the first day with anything, and keeps empty days after it", () => {
    const rows = dayRows(
      [period("computer", "2026-07-07T10:00", "2026-07-07T11:00")],
      TODAY,
      28,
    );
    expect(rows.map((r) => r.date.getDate())).toEqual([7, 8, 9, 10]);
  });

  it("leaves out what is older than the days asked for", () => {
    const old = period("computer", "2026-07-01T10:00", "2026-07-01T11:00");
    expect(dayRows([old], TODAY, 3)).toEqual([]);
  });
});

describe("blockAt", () => {
  it("finds what was going on, and nothing in between", () => {
    const [row] = dayRows(
      [
        period("sleep", "2026-07-10T01:00", "2026-07-10T08:00"),
        period("computer", "2026-07-10T09:00", "2026-07-10T10:00"),
      ],
      TODAY,
      1,
    );
    expect(blockAt(row, 60)?.kind).toBe("sleep");
    expect(blockAt(row, 480)).toBeNull();
    expect(blockAt(row, 599)?.kind).toBe("computer");
  });
});

describe("summarizeKinds", () => {
  const of = (periods: DayPeriod[], kind: DayPeriod["kind"], days = 28) =>
    summarizeKinds(dayRows(periods, TODAY, days), TODAY).find(
      (k) => k.kind === kind,
    );

  it("averages over the days that have any, without today", () => {
    const computer = of(
      [
        period("computer", "2026-07-06T10:00", "2026-07-06T12:00"),
        period("computer", "2026-07-08T10:00", "2026-07-08T11:00"),
        period("computer", "2026-07-08T12:00", "2026-07-08T15:00"),
        period("computer", "2026-07-10T09:00", "2026-07-10T09:10"),
      ],
      "computer",
    );
    expect(computer).toEqual({
      kind: "computer",
      averageSecs: 3 * 3600,
      quietSince: null,
    });
  });

  it("says since when nothing has come, after a week", () => {
    const night = (day: string) =>
      period("sleep", `2026-07-${day}T01:00`, `2026-07-${day}T08:00`);
    expect(of([night("02")], "sleep")?.quietSince).toEqual(
      new Date(2026, 6, 2),
    );
    expect(of([night("03")], "sleep")?.quietSince).toBeNull();
  });

  it("has no average for what was never recorded", () => {
    expect(of([], "call")).toEqual({
      kind: "call",
      averageSecs: null,
      quietSince: null,
    });
  });
});

describe("kindPath", () => {
  it("draws each block on its day's row, one kind at a time", () => {
    const rows = dayRows(
      [
        period("sleep", "2026-07-09T01:00", "2026-07-09T02:00"),
        period("computer", "2026-07-10T03:00", "2026-07-10T04:00"),
      ],
      TODAY,
      2,
    );
    expect(kindPath(rows, "sleep", 7, 1)).toBe("M60.0 0H120.0v6H60.0z");
    expect(kindPath(rows, "computer", 7, 1)).toBe("M180.0 7H240.0v6H180.0z");
  });
});

describe("rowLabels", () => {
  const rows = dayRows(
    [period("sleep", "2026-06-20T01:00", "2026-06-20T02:00")],
    TODAY,
    28,
  );

  it("names a day a week, or the first of each month", () => {
    expect(rowLabels(rows, "week").map((l) => l.text)).toEqual([
      "20 Jun",
      "27 Jun",
      "4 Jul",
    ]);
    expect(rowLabels(rows, "month")).toEqual([{ row: 11, text: "Jul" }]);
  });
});
