import { describe, expect, it } from "vitest";
import { apiDate as due } from "./local-day";
import { describeDue } from "./task-format";

const NOW = new Date(2026, 9, 8, 12); // Thursday

describe("describeDue", () => {
  it("says when a late task was due, without counting days", () => {
    expect(describeDue(due("2026-10-07"), NOW)).toEqual({
      label: "Yesterday",
      tone: "overdue",
    });
    expect(describeDue(due("2026-10-05"), NOW)).toEqual({
      label: "Since Mon",
      tone: "overdue",
    });
    expect(describeDue(due("2026-09-20"), NOW)).toEqual({
      label: "Since 20 Sep",
      tone: "overdue",
    });
  });

  it("names today and the days ahead", () => {
    expect(describeDue(due("2026-10-08"), NOW)).toEqual({
      label: "Today",
      tone: "today",
    });
    expect(describeDue(due("2026-10-09"), NOW)).toEqual({
      label: "Tomorrow",
      tone: "upcoming",
    });
    expect(describeDue(due("2026-10-10"), NOW)).toEqual({
      label: "Sat",
      tone: "upcoming",
    });
    expect(describeDue(due("2026-10-14"), NOW)).toEqual({
      label: "Wed",
      tone: "upcoming",
    });
  });

  it("dates a task a week or more ahead", () => {
    expect(describeDue(due("2026-10-15"), NOW)).toEqual({
      label: "15 Oct",
      tone: "upcoming",
    });
    expect(describeDue(due("2026-11-03"), NOW)).toEqual({
      label: "3 Nov",
      tone: "upcoming",
    });
  });
});
