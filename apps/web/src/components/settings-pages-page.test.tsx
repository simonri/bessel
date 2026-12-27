// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render as renderPlain,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsProvider } from "@/hooks/use-settings";
import { PagesPage } from "./settings-pages-page";

vi.mock("@/components/use-page-visibility", () => ({
  usePageVisibility: () => ({
    isVisible: (page: string) => page === "sleep",
    isSettled: () => true,
  }),
}));

const use = vi.hoisted(() => ({ counted_since: null as Date | null }));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  getPageUseOptions: () => ({
    queryKey: ["page-use"],
    queryFn: async () => ({
      counted_since: use.counted_since,
      pages: [
        {
          page: "sleep",
          last_day: new Date("2026-10-07T00:00:00Z"),
          days: 1,
          visits: 3,
        },
        {
          page: "ios-today",
          last_day: new Date("2026-10-06T00:00:00Z"),
          days: 4,
          visits: 9,
        },
      ],
    }),
  }),
}));

const render = (node: ReactNode) =>
  renderPlain(
    <QueryClientProvider client={new QueryClient()}>
      {node}
    </QueryClientProvider>,
  );

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, String(value));
    },
    removeItem: (key) => {
      data.delete(key);
    },
    clear: () => data.clear(),
    key: (index) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  };
}
Object.defineProperty(window, "localStorage", {
  value: memoryStorage(),
  configurable: true,
});

beforeEach(() => {
  window.localStorage.clear();
  use.counted_since = null;
});
afterEach(cleanup);

const saved = () =>
  JSON.parse(window.localStorage.getItem("bessel:settings") ?? "{}");

describe("PagesPage", () => {
  it("has a switch per optional page showing whether it's in the sidebar", () => {
    render(
      <SettingsProvider>
        <PagesPage />
      </SettingsProvider>,
    );

    const checked = (name: string) =>
      screen.getByRole("switch", { name }).getAttribute("aria-checked");
    expect(checked("Sleep")).toBe("true");
    expect(checked("Screen time")).toBe("false");
    expect(checked("Trading")).toBe("false");
    expect(checked("Investments")).toBe("false");
  });

  it("saves the choice when a switch is flipped", () => {
    render(
      <SettingsProvider>
        <PagesPage />
      </SettingsProvider>,
    );

    fireEvent.click(screen.getByRole("switch", { name: "Screen time" }));
    fireEvent.click(screen.getByRole("switch", { name: "Sleep" }));

    expect(saved().pageChoices).toEqual({ activity: true, sleep: false });
  });

  it("says when each page was last opened, once anything is counted", async () => {
    const page = (
      <SettingsProvider>
        <PagesPage />
      </SettingsProvider>
    );
    render(page);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("What you open")).toBeNull();
    expect(screen.getByText("Optional pages")).toBeTruthy();
    cleanup();

    use.counted_since = new Date("2026-10-01T00:00:00Z");
    render(page);
    expect(await screen.findByText("Last opened 7 Oct 2026")).toBeTruthy();
    expect(screen.getByText("1 day")).toBeTruthy();
    expect(screen.getByText("iPhone - today")).toBeTruthy();
    expect(screen.getByText("4 days")).toBeTruthy();
    // Hidden from the sidebar, so not listed as unused.
    expect(screen.queryByText(/^Not opened since/)).toBeNull();
  });
});
