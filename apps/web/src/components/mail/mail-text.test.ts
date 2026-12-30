import { describe, expect, it } from "vitest";
import { trip } from "./examples";
import {
  fileSize,
  initial,
  mailDate,
  parsePerson,
  peopleNamed,
  splitPeople,
  threadPeople,
} from "./mail-text";

describe("mail text", () => {
  it("shows the time today, then the day, then the year too", () => {
    const now = new Date(2027, 0, 2, 12);
    expect(mailDate(new Date(2027, 0, 2, 9, 5), now)).toBe("09:05");
    expect(mailDate(new Date(2027, 0, 1, 23), now)).toBe("1 Jan");
    expect(mailDate(new Date(2026, 11, 31), now)).toBe("31 Dec 2026");
  });

  it("finds a letter to stand for a name", () => {
    expect([initial('"åke"'), initial("<!>")]).toEqual(["Å", "?"]);
  });

  it("calls the user you", () => {
    expect(peopleNamed(trip.people, new Set(["robin@example.com"]))).toMatch(
      /^you, /,
    );
  });

  it("names one person in full and several by first name", () => {
    const [robin, kim] = trip.people;
    const people = (...list: typeof trip.people) =>
      threadPeople({ ...trip, people: list });
    expect(people(robin)).toBe("Robin Ek");
    expect(people(robin, kim)).toBe("Robin, Kim");
    expect(people({ name: "Ek, Robin", address: "r@x.se" }, kim)).toBe(
      "Ek, Robin, Kim",
    );
    expect(people({ name: null, address: "r@x.se" })).toBe("r@x.se");
    expect(people()).toBe("No one");
  });

  it("writes sizes as people read them", () => {
    expect([12, 1500, 999_700, 3_400_000].map(fileSize)).toEqual([
      "12 B",
      "2 kB",
      "1.0 MB",
      "3.4 MB",
    ]);
  });
});

describe("addresses", () => {
  it("are read as people write and paste them", () => {
    expect(
      splitPeople('"Ek, Robin" <robin@example.com>; kim@example.com\nnobody'),
    ).toEqual({
      people: [
        { name: "Ek, Robin", address: "robin@example.com" },
        { name: null, address: "kim@example.com" },
      ],
      rest: "nobody",
    });
    for (const wrong of ["kim", "kim@", "kim@example", "a b@example.com", "<>"])
      expect(parsePerson(wrong)).toBeNull();
  });
});
