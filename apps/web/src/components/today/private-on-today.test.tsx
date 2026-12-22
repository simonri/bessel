// @vitest-environment jsdom
import type { EventBrief } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiDate } from "@/lib/local-day";

const stub = vi.hoisted(() => ({
  showSensitive: false,
  life: [] as unknown[],
}));
vi.mock("@/hooks/use-settings", () => ({
  useSettings: () => ({ settings: { showSensitive: stub.showSensitive } }),
}));
vi.mock("./use-life-events", () => ({ useLifeEvents: () => stub.life }));
vi.mock("./get-started", () => ({ useGetStarted: () => ({ shown: false }) }));
vi.mock("@/components/recurring/use-recurring", () => ({
  useRecurring: () => ({ data: undefined }),
}));
vi.mock("@/components/calendar/use-calendar-data", () => ({
  toCalendarEvent: () => null,
  useCalendarAccounts: () => ({ accounts: [] }),
}));

const { MemoryBlock } = await import("./memory-block");
const { AgendaBlock } = await import("./agenda-block");

const NOW = new Date(2026, 9, 8, 14);
const event = (title: string, day: string, sensitivity: string) =>
  ({
    id: title,
    title,
    kind: "event",
    happened_on: apiDate(day),
    precision: "day",
    importance: 5,
    approximate: false,
    sensitivity,
  }) as EventBrief;

function mount(day: string, block: React.ReactNode) {
  stub.life = [event("Kept to myself", day, "private")];
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { enabled: false } },
        })
      }
    >
      {block}
    </QueryClientProvider>,
  );
}
afterEach(cleanup);

describe.each([
  ["a memory", "2025-10-08", <MemoryBlock key="memory" now={NOW} />],
  ["the week", "2026-10-10", <AgendaBlock key="week" now={NOW} tasks={[]} />],
])("something private in %s", (_, day, block) => {
  it("stays off Today until the user lets it show there", () => {
    stub.showSensitive = false;
    const hidden = mount(day, block);
    expect(screen.queryByText("Kept to myself")).toBeNull();
    hidden.unmount();

    stub.showSensitive = true;
    mount(day, block);
    expect(screen.getByText("Kept to myself")).toBeTruthy();
  });
});
