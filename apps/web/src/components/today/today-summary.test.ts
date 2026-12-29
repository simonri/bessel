import type {
  AccountOverview,
  EventBrief,
  TaskSchema,
  UpcomingPayment,
} from "@bessel/client";
import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/components/calendar/calendar-types";
import { apiDate } from "@/lib/local-day";
import { memoryOfTheDay, todayTasks, weekAgenda } from "./today-summary";

const NOW = new Date(2026, 9, 8, 14, 0);
const at = (day: number, h: number) => new Date(2026, 9, day, h);

const task = (title: string, extra: Partial<TaskSchema> = {}) =>
  ({ id: title, title, status: "todo", ...extra }) as TaskSchema;
const titles = (list: readonly { title: string }[]) => list.map((x) => x.title);

describe("todayTasks", () => {
  const tasks = [
    task("today", { due_date: apiDate("2026-10-08") }),
    task("late", { due_date: apiDate("2026-10-06") }),
    task("late and urgent", { due_date: apiDate("2026-10-07"), priority: 4 }),
    task("review", { status: "in_review" }),
    task("next week", { due_date: apiDate("2026-10-14") }),
    task("someday"),
  ];

  it("starts with the most pressing one due, and lists the rest after it", () => {
    const { focus, rest } = todayTasks(tasks, NOW);
    expect(focus?.title).toBe("late and urgent");
    expect(titles(rest)).toEqual(["late", "today", "review"]);
  });

  it("keeps to what's already started", () => {
    const started = task("started", { status: "in_progress" });
    expect(todayTasks([...tasks, started], NOW).focus?.title).toBe("started");
  });

  it("has nothing to start with when nothing is due", () => {
    expect(todayTasks([task("someday")], NOW).focus).toBeNull();
  });
});

describe("weekAgenda", () => {
  const details = { myResponse: null } as CalendarEvent["details"];
  const timed = (title: string, day: number, h: number, extra = {}) =>
    ({
      id: title,
      calendarId: "mine",
      title,
      allDay: false,
      start: at(day, h),
      end: at(day, h + 1),
      details,
      ...extra,
    }) as CalendarEvent;
  const life = (title: string, day: string, extra = {}) =>
    ({
      id: title,
      title,
      happened_on: apiDate(day),
      precision: "day",
      sensitivity: "normal",
      ...extra,
    }) as EventBrief;
  const bill = (name: string, day: string, amount: number, extra = {}) =>
    ({
      key: name,
      name,
      date: apiDate(day),
      amount,
      currency: "SEK",
      direction: "debit",
      bank_account_id: "card",
      late: false,
      ...extra,
    }) as UpcomingPayment;
  const account = (current_balance: number | null, extra = {}) =>
    ({
      id: "card",
      name: "Everyday",
      currency: "SEK",
      subtype: "checking",
      current_balance,
      ...extra,
    }) as AccountOverview;

  const agenda = (parts: Partial<Parameters<typeof weekAgenda>[0]>) =>
    weekAgenda({
      now: NOW,
      events: [],
      calendars: new Set(["mine"]),
      life: [],
      bills: [],
      accounts: [],
      tasks: [],
      ...parts,
    });

  it("puts dates from every page in one list, by day and time", () => {
    const items = agenda({
      events: [timed("Dentist", 9, 15), timed("Gym", 9, 8)],
      life: [life("Last day to cancel", "2026-10-09")],
      bills: [bill("Rent", "2026-10-12", 100)],
      tasks: [task("Tax", { due_date: apiDate("2026-10-10") })],
    });
    expect(items.map((i) => [i.day.slice(8), i.time, i.title])).toEqual([
      ["09", null, "Last day to cancel"],
      ["09", "08:00", "Gym"],
      ["09", "15:00", "Dentist"],
      ["10", null, "Tax"],
      ["12", null, "Rent"],
    ]);
  });

  it("shows an all-day event through its last day, not the day after", () => {
    const allDay = (title: string, startDate: string, endDate: string) =>
      timed(title, 1, 0, { allDay: true, startDate, endDate });
    const items = agenda({
      events: [
        allDay("Birthday yesterday", "2026-10-07", "2026-10-08"),
        allDay("Trip", "2026-10-06", "2026-10-09"),
      ],
    });
    expect(items.map((i) => [i.title, i.day])).toEqual([
      ["Trip", "2026-10-08"],
    ]);
  });

  it("gives what began on an earlier day no time today", () => {
    const items = agenda({
      events: [timed("Conference", 7, 15, { end: at(9, 18) })],
    });
    expect(items.map((i) => [i.day, i.time])).toEqual([["2026-10-08", null]]);
  });

  it("leaves out what's over, declined, too far off or on a calendar that isn't shown", () => {
    const items = agenda({
      events: [
        timed("Over", 8, 9),
        timed("Declined", 9, 9, {
          details: { ...details, myResponse: "declined" },
        }),
        timed("Colleague's", 9, 9, { calendarId: "colleague" }),
        timed("Far off", 20, 9),
        timed("On now", 8, 13, { end: at(8, 15) }),
      ],
      life: [life("Yesterday", "2026-10-07"), life("Later", "2026-10-30")],
    });
    expect(titles(items)).toEqual(["On now"]);
  });

  it("never shows anything sensitive from Life", () => {
    const items = agenda({
      life: ["private", "relationships", "health", "money"].map((sensitivity) =>
        life(sensitivity, "2026-10-09", { sensitivity }),
      ),
    });
    expect(items).toEqual([]);
  });

  it("shows it when the user lets it", () => {
    const items = agenda({
      life: [life("Date", "2026-10-09", { sensitivity: "private" })],
      showSensitive: true,
    });
    expect(titles(items)).toEqual(["Date"]);
  });

  it("doesn't list a date twice when it's already a task", () => {
    const items = agenda({
      life: [
        life("HostPlace invoice is due", "2026-10-10"),
        life("Pay day", "2026-10-10"),
      ],
      tasks: [task("Pay HostPlace invoice"), task("Pay someone")],
    });
    expect(titles(items)).toEqual(["Pay day"]);
  });

  it("warns when the account can't cover a bill, counting those before it", () => {
    const short = (accounts: AccountOverview[]) =>
      agenda({
        bills: [
          bill("Second", "2026-10-10", 60),
          bill("First", "2026-10-09", 60),
        ],
        accounts,
      }).map((i) => [i.title, i.bill?.short]);
    expect(short([account(100)])).toEqual([
      ["First", null],
      ["Second", "Everyday"],
    ]);
    expect(short([account(120)])).toEqual([
      ["First", null],
      ["Second", null],
    ]);
  });

  it("doesn't warn about a credit card or an account with no known balance", () => {
    for (const accounts of [
      [account(null)],
      [account(0, { subtype: "credit_card" })],
      [account(0, { currency: "EUR" })],
      [],
    ])
      expect(
        agenda({ bills: [bill("Rent", "2026-10-09", 60)], accounts })[0].bill
          ?.short,
      ).toBeNull();
  });

  it("leaves out income and payments that never came", () => {
    const items = agenda({
      bills: [
        bill("Salary", "2026-10-09", 60, { direction: "credit" }),
        bill("Old", "2026-10-09", 60, { late: true }),
      ],
    });
    expect(items).toEqual([]);
  });

  it("leaves out tasks Claude has", () => {
    const due = (id: string, assignee: TaskSchema["assignee"]) =>
      ({
        id,
        title: id,
        status: "todo",
        assignee,
        due_date: apiDate("2026-10-10"),
      }) as TaskSchema;
    const items = agenda({ tasks: [due("mine", "me"), due("its", "claude")] });
    expect(items.map((item) => item.title)).toEqual(["mine"]);
  });
});

describe("memoryOfTheDay", () => {
  const past = (title: string, day: string, extra = {}) =>
    ({
      title,
      kind: "event",
      happened_on: apiDate(day),
      precision: "day",
      approximate: false,
      importance: 3,
      sensitivity: "normal",
      ...extra,
    }) as EventBrief;
  const found = (events: EventBrief[], sensitive = false) => {
    const memory = memoryOfTheDay(events, NOW, sensitive);
    return memory && [memory.when, memory.event.title];
  };

  it("picks the longest ago, and the one that mattered most that day", () => {
    const events = [
      past("Month", "2026-09-08"),
      past("Year", "2025-10-08"),
      past("Small", "2023-10-08"),
      past("Big", "2023-10-08", { importance: 5 }),
    ];
    expect(found(events)).toEqual(["3 years ago today", "Big"]);
    expect(found(events.slice(0, 2))).toEqual(["A year ago today", "Year"]);
    expect(found(events.slice(0, 1))).toEqual(["A month ago today", "Month"]);
  });

  it("only knows days it's sure of, and keeps private ones to itself", () => {
    expect(
      found([
        past("Rough", "2025-10-08", { precision: "month" }),
        past("Around", "2025-10-08", { approximate: true }),
        past("Other day", "2025-10-09"),
        past("Trifle", "2025-10-08", { importance: 2 }),
      ]),
    ).toBeNull();
    const secret = [past("Date", "2025-10-08", { sensitivity: "private" })];
    expect(found(secret)).toBeNull();
    expect(found(secret, true)).toEqual(["A year ago today", "Date"]);
  });
});
