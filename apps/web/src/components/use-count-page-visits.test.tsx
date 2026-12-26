// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PageKey } from "@/components/pages";

const count = vi.hoisted(() => vi.fn());
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  countPageVisit: count,
}));

const { useCountPageVisits } = await import("./use-count-page-visits");

const focused = vi.spyOn(document, "hasFocus");
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 9, 8, 23, 50) });
  count.mockReset().mockResolvedValue({});
  focused.mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const open = (page: PageKey) =>
  renderHook(({ page }) => useCountPageVisits(page), {
    initialProps: { page },
  });
const pages = () => count.mock.calls.map(([sent]) => sent.body.page);

it("counts a page once per stay, and not one passed by", () => {
  const { rerender } = open("tasks");
  vi.advanceTimersByTime(4_000);
  rerender({ page: "life" });
  vi.advanceTimersByTime(60_000);
  fireEvent.focus(window);
  vi.advanceTimersByTime(60_000);
  expect(pages()).toEqual(["life"]);

  rerender({ page: "tasks" });
  vi.advanceTimersByTime(5_000);
  expect(pages()).toEqual(["life", "tasks"]);
});

it("waits until the window is looked at", () => {
  focused.mockReturnValue(false);
  open("tasks");
  vi.advanceTimersByTime(60_000);
  fireEvent.focus(window);
  vi.advanceTimersByTime(4_000);
  fireEvent.blur(window);
  vi.advanceTimersByTime(60_000);
  expect(pages()).toEqual([]);

  fireEvent.focus(window);
  vi.advanceTimersByTime(5_000);
  expect(pages()).toEqual(["tasks"]);
});

it("counts a page left open again the next day", () => {
  open("today");
  vi.advanceTimersByTime(5_000);
  expect(pages()).toEqual(["today"]);
  act(() => vi.advanceTimersByTime(11 * 60_000));
  vi.advanceTimersByTime(5_000);
  expect(pages()).toEqual(["today", "today"]);
});
