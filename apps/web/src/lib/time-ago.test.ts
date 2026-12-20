import { describe, expect, it } from "vitest";
import { timeAgo } from "./time-ago";

describe("timeAgo", () => {
  const now = new Date(2026, 0, 31, 12).getTime();
  const minute = 60_000;

  it.each([
    [0, "just now"],
    [5 * minute, "5m ago"],
    [3 * 60 * minute, "3h ago"],
    [12 * 24 * 60 * minute, "12d ago"],
    [30 * 24 * 60 * minute, "1 Jan 2026"],
  ])("%i ms back is %s", (ms, label) => {
    expect(timeAgo(now - ms, now)).toBe(label);
  });
});
