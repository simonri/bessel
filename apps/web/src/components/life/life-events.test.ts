import type { EventBrief } from "@bessel/client";
import { describe, expect, it } from "vitest";
import { birthdayText, byMonth, eventDays } from "./life-events";

const event = (from: string, to?: string) =>
  ({
    happened_on: new Date(`${from}T00:00:00Z`),
    ended_on: to ? new Date(`${to}T00:00:00Z`) : null,
  }) as EventBrief;

describe("eventDays", () => {
  it("shows one day, or from and to", () => {
    expect(eventDays(event("2026-12-19"))).toBe("Sat 19 Dec");
    expect(eventDays(event("2026-12-19", "2026-12-19"))).toBe("Sat 19 Dec");
    expect(eventDays(event("2026-11-16", "2026-12-19"))).toBe(
      "16 Nov - 19 Dec",
    );
    expect(eventDays(event("2026-12-30", "2027-01-02"))).toBe(
      "30 Dec 2026 - 2 Jan 2027",
    );
  });
});

describe("byMonth", () => {
  it("keeps what is coming apart from this month so far", () => {
    const groups = byMonth(
      [
        event("2027-01-05"),
        event("2026-12-23"),
        event("2026-12-22"),
        event("2026-12-01"),
        event("2026-11-30"),
      ],
      "2026-12-22",
    );
    expect(groups.map((g) => [g.label, g.events.length])).toEqual([
      ["Coming up", 2],
      ["December 2026", 2],
      ["November 2026", 1],
    ]);
  });
});

describe("birthdayText", () => {
  it("leaves the year out when it isn't known", () => {
    expect(birthdayText("--02-29")).toBe("29 Feb");
    expect(birthdayText("1998-05-03")).toBe("3 May 1998");
  });
});
