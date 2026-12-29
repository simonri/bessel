import type { TaskSchema } from "@bessel/client";
import { format } from "date-fns";
import { describe, expect, it } from "vitest";
import { claudeProgress, claudeStarts } from "./claude-tasks";

const clock = (utc: string) => format(new Date(utc), "HH:mm");
const NOW = new Date("2026-12-29T12:00:00Z");
const task = (extra: Partial<TaskSchema>) =>
  ({ id: "t", title: "t", status: "todo", ...extra }) as TaskSchema;

describe("claudeStarts", () => {
  it("is half past five in Sweden, winter and summer, by the clock here", () => {
    expect(claudeStarts(NOW)).toBe(clock("2026-12-29T04:30:00Z"));
    expect(claudeStarts(new Date("2026-07-01T22:00:00Z"))).toBe(
      clock("2026-07-01T03:30:00Z"),
    );
  });
});

describe("claudeProgress", () => {
  it.each([
    [{}, `Claude, starts ${claudeStarts(NOW)}`],
    [{ status: "in_progress" }, "Claude is on it"],
    [{ status: "in_review" }, "Claude is done"],
    [{ status: "done" }, "Claude"],
    [{ is_recurring: true, due_date: new Date("2027-01-04") }, "Claude"],
    [
      { is_recurring: true, due_date: new Date("2026-12-29") },
      `Claude, starts ${claudeStarts(NOW)}`,
    ],
  ] as [Partial<TaskSchema>, string][])("says for %j", (extra, label) => {
    expect(claudeProgress(task(extra), NOW)).toBe(label);
  });
});
