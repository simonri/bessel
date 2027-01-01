// @vitest-environment jsdom
import type { DayPeriod } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OpenPageContext } from "@/components/open-page-context";
import { EveryMinute } from "./every-minute";

const getDayPeriods = vi.hoisted(() => vi.fn());
const setSelectedDay = vi.hoisted(() => vi.fn());
vi.mock("@bessel/client", () => ({
  getDayPeriodsOptions: ({ query }: { query: { start_ts: number } }) => ({
    queryKey: ["periods", query],
    queryFn: () => getDayPeriods(query),
  }),
}));
vi.mock("@/lib/client", () => ({ client: {} }));
vi.mock("@/lib/selected-day", () => ({ setSelectedDay }));

const ts = (text: string) => new Date(text).getTime() / 1000;
const PERIODS: DayPeriod[] = [
  {
    kind: "sleep",
    start_ts: ts("2026-07-09T01:00"),
    end_ts: ts("2026-07-09T08:00"),
  },
  {
    kind: "computer",
    start_ts: ts("2026-07-10T09:00"),
    end_ts: ts("2026-07-10T10:30"),
  },
];
const openPage = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 6, 10, 12) });
  getDayPeriods.mockResolvedValue({ periods: PERIODS });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function chart() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <OpenPageContext.Provider value={openPage}>
        <EveryMinute />
      </OpenPageContext.Provider>
    </QueryClientProvider>,
  );
  const svg = await screen.findByRole("img", { name: /^2 days/ });
  // 1440 wide and two rows of 7 high, so a pixel is a minute.
  svg.getBoundingClientRect = () => new DOMRect(0, 0, 1440, 14);
  return svg;
}

describe("EveryMinute", () => {
  it("tells what was going on under the pointer, until it leaves", async () => {
    const svg = await chart();
    fireEvent.mouseMove(svg, { clientX: 120, clientY: 3 });
    expect(screen.getByText("Thursday 9 July")).toBeTruthy();
    expect(screen.getByText("01:00 - 08:00")).toBeTruthy();
    fireEvent.mouseMove(svg, { clientX: 700, clientY: 10 });
    expect(screen.getByText("Friday 10 July")).toBeTruthy();
    expect(screen.getByText("Nothing recorded")).toBeTruthy();
    fireEvent.mouseLeave(svg);
    expect(screen.queryByText("Friday 10 July")).toBeNull();
  });

  it("keeps a pressed spot, and opens its day", async () => {
    const svg = await chart();
    fireEvent.click(svg, { clientX: 600, clientY: 10 });
    fireEvent.mouseLeave(svg);
    fireEvent.click(screen.getByRole("button", { name: "Open day" }));
    expect(setSelectedDay).toHaveBeenCalledWith("2026-07-10");
    expect(openPage).toHaveBeenCalledWith("timeline");
  });

  it("opens the evening before for the small hours, as the Overview counts days", async () => {
    fireEvent.click(await chart(), { clientX: 120, clientY: 3 });
    fireEvent.click(screen.getByRole("button", { name: "Open day" }));
    expect(setSelectedDay).toHaveBeenCalledWith("2026-07-08");
  });

  it("lets go of a pressed spot on Escape", async () => {
    fireEvent.click(await chart(), { clientX: 600, clientY: 10 });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Open day" })).toBeNull();
  });

  it("asks further back when a longer range is picked", async () => {
    await chart();
    fireEvent.click(screen.getByRole("button", { name: "1 year" }));
    await waitFor(() => expect(getDayPeriods).toHaveBeenCalledTimes(2));
    expect(getDayPeriods.mock.calls.map(([q]) => q)).toEqual([
      { start_ts: ts("2026-05-02T00:00"), end_ts: ts("2026-07-11T00:00") },
      { start_ts: ts("2025-07-11T00:00"), end_ts: ts("2026-07-11T00:00") },
    ]);
  });
});
