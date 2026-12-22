import type { EventBrief } from "@bessel/client";
import { describe, expect, it } from "vitest";
import {
  birthdayText,
  byMonth,
  eventDays,
  socialUrl,
  storyYears,
} from "./life-events";
import { readAccount, readBirthday } from "./person-form";

const event = (from: string, to?: string, more?: Partial<EventBrief>) =>
  ({
    precision: "day",
    approximate: false,
    ...more,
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

describe("eventDays for a rough date", () => {
  const year = { precision: "year" as const };

  it("says no more than is known", () => {
    expect(eventDays(event("2009-01-01", undefined, year))).toBe("2009");
    expect(
      eventDays(event("2009-01-01", undefined, { ...year, approximate: true })),
    ).toBe("Around 2009");
    expect(eventDays(event("2022-01-01", "2024-12-31", year))).toBe(
      "2022 - 2024",
    );
    expect(eventDays(event("2022-01-01", "2022-12-31", year))).toBe("2022");
    expect(
      eventDays(event("2022-06-01", "2024-02-29", { precision: "month" })),
    ).toBe("Jun 2022 - Feb 2024");
  });

  it("carries the year in a life story", () => {
    expect(eventDays(event("1992-05-03"), true)).toBe("3 May 1992");
  });
});

describe("byMonth", () => {
  it("puts what only has a year under the year", () => {
    const groups = byMonth(
      [
        event("2022-06-10"),
        event("2022-01-01", undefined, { precision: "year" }),
      ],
      "2026-12-22",
    );
    expect(groups.map((g) => g.label)).toEqual(["June 2022", "2022"]);
  });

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
  const today = new Date(2026, 4, 2);

  it("tells the age when the year is known", () => {
    expect(birthdayText("1998-05-03", today)).toBe("3 May 1998 (27)");
    expect(birthdayText("1998-05-02", today)).toBe("2 May 1998 (28)");
    expect(birthdayText("--02-29", today)).toBe("29 Feb");
  });
});

describe("socialUrl", () => {
  const social = (platform: string, handle: string | null, url = null) => ({
    platform,
    handle,
    url,
  });

  it("links to sites it knows, and nowhere else", () => {
    expect(socialUrl(social("Instagram", "anna.b"))).toBe(
      "https://www.instagram.com/anna.b",
    );
    expect(socialUrl(social("Forum", "anna"))).toBeNull();
    expect(socialUrl(social("Instagram", null))).toBeNull();
    expect(socialUrl(social("X", "../evil"))).toBe("https://x.com/..%2Fevil");
  });
});

describe("what is typed in the card", () => {
  it("tells a user name from an address", () => {
    expect(readAccount(" @anna ")).toEqual({ handle: "anna", url: null });
    expect(readAccount("https://x.com/anna")).toEqual({
      handle: null,
      url: "https://x.com/anna",
    });
    expect(readAccount(" ")).toEqual({ handle: null, url: null });
  });

  it("reads a birthday with or without the year", () => {
    expect(readBirthday("1992-05-03")).toBe("1992-05-03");
    expect(readBirthday("05-03")).toBe("--05-03");
    expect(readBirthday("3 maj")).toBeNull();
  });
});

describe("storyYears", () => {
  it("has a year at a time, without the diary, trifles and what's ahead", () => {
    const story = storyYears(
      [
        event("2027-01-02", undefined, { importance: 4 }),
        event("2026-12-14", "2026-12-20", { kind: "chapter", importance: 2 }),
        event("2026-05-03", undefined, { kind: "event", importance: 3 }),
        event("2026-05-02", undefined, { kind: "event", importance: 2 }),
        event("2026-05-01", undefined, { kind: "day", importance: 5 }),
        event("2003-10-15", undefined, { kind: "event", importance: 5 }),
      ],
      "2026-12-22",
    );
    expect(story.map((y) => [y.year, y.events.length])).toEqual([
      [2026, 2],
      [2003, 1],
    ]);
  });
});
