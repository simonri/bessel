// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  accounts: [] as unknown[],
  upcoming: [] as unknown[],
  events: [] as unknown[],
  nights: [] as unknown[],
  sources: [] as string[],
  sessions: [] as unknown[],
  open: vi.fn(),
  months: [] as object[],
}));

vi.mock("@/lib/environment", () => ({ isDesktop: true }));
vi.mock("@/components/claude-sessions/use-open-claude-session", () => ({
  useOpenClaudeSession: () => api.open,
}));
vi.mock(
  "@/components/claude-sessions/claude-sessions-store",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    useClaudeSessions: () => ({
      sessions: api.sessions,
      external: [],
      available: true,
    }),
  }),
);
vi.mock("@bessel/client", async (importOriginal) => {
  const query = (key: string, data: () => unknown) => () => ({
    queryKey: [key],
    queryFn: async () => data(),
  });
  return {
    ...(await importOriginal<typeof import("@bessel/client")>()),
    getAccountsOverviewOptions: query("overview", () => ({
      accounts: api.accounts,
      totals: [
        { owner: "personal", currency: "SEK", cash: 40_000, net: 100_000 },
        { owner: "company", currency: "SEK", net: 50_000 },
        { owner: "personal", currency: "EUR", net: 700 },
      ],
    })),
    getTransactionSummaryOptions: (options: { query: object }) => ({
      queryKey: ["summary", options.query],
      queryFn: async () => {
        api.months.push(options.query);
        return {
          currencies: [
            {
              currency: "SEK",
              income: 30_000,
              spending: 12_000,
              average_spending: 20_000,
            },
          ],
        };
      },
    }),
    listRecurringPaymentsOptions: query("recurring", () => ({
      series: [],
      upcoming: api.upcoming,
      totals: [],
    })),
    listMemoryEventsOptions: query("events", () => ({
      events: api.events,
      total: api.events.length,
    })),
    getDailySleepOptions: query("sleep", () => ({ nights: api.nights })),
    listActivitySourcesOptions: query("sources", () => ({
      sources: api.sources,
    })),
    getActivitySummaryOptions: query("screen", () => ({
      total_active_secs: 3600,
      apps: [{ app_class: "Chromium" }],
    })),
  };
});

const { MoneyBlock, SessionsBlock } = await import("./side-blocks");

const NOW = new Date();

function mount(node: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {node}
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.accounts = [{ id: "a", name: "Fine", source: { issue: null } }];
  api.upcoming = [];
  api.events = [];
  api.nights = [];
  api.sources = [];
  api.sessions = [];
  api.open.mockReset();
  api.months = [];
});
afterEach(cleanup);

const text = (name: string) =>
  screen.getByRole("region", { name }).textContent?.replace(/\s/g, " ") ?? "";

describe("MoneyBlock", () => {
  it("tells what there is to pay with, the month against usual, and the total", async () => {
    mount(<MoneyBlock now={NOW} />);
    await waitFor(() => expect(text("Money")).toContain("of usual 200 kr"));
    expect(text("Money")).toContain("Your cash400 kr");
    expect(text("Money")).toContain("120 kr");
    expect(text("Money")).toContain("Net worth1 500 kr");
    expect(screen.queryByRole("list", { name: "Not up to date" })).toBeNull();
  });

  it("asks for the month it names", async () => {
    mount(<MoneyBlock now={new Date(2027, 0, 1, 0, 30)} />);
    expect(await screen.findByText("Spent in January")).toBeTruthy();
    expect(api.months).toEqual([{ year: 2027, month: 1 }]);
  });

  it("names accounts that stopped updating, and what to do", async () => {
    api.accounts = [
      { id: "a", name: "Fine", source: { issue: null } },
      {
        id: "b",
        name: "Old card",
        source: { issue: {}, problem: "Import again." },
      },
    ];
    mount(<MoneyBlock now={NOW} />);
    const list = await screen.findByRole("list", { name: "Not up to date" });
    expect(list.textContent).toBe("Old cardImport again.");
  });

  it("isn't there without accounts", async () => {
    api.accounts = [];
    const { container } = mount(<MoneyBlock now={NOW} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.innerHTML).toBe("");
  });
});

describe("SessionsBlock", () => {
  const session = (key: string, status: string, createdAt: number) => ({
    key,
    name: key,
    status,
    createdAt,
  });

  it("puts the one waiting for an answer first, leaves out ended ones, and opens on click", () => {
    api.sessions = [
      session("Older", "working", 1),
      session("Ended", "ended", 9),
      session("Newer", "idle", 3),
      session("Asking", "waiting", 2),
    ];
    mount(<SessionsBlock />);
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["AskingNeeds you", "NewerReady", "OlderWorking"]);
    fireEvent.click(screen.getByRole("button", { name: /Asking/ }));
    expect(api.open).toHaveBeenCalledWith(
      expect.objectContaining({ key: "Asking" }),
    );
  });
});
