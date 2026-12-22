// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { addDays, format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiDate } from "@/lib/local-day";

const api = vi.hoisted(() => ({
  accounts: [{ id: "a" }] as unknown[],
  upcoming: [] as unknown[],
  events: [] as unknown[],
  nights: [] as unknown[],
  sources: [] as string[],
  sessions: [] as unknown[],
  open: vi.fn(),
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
        { owner: "personal", currency: "SEK", net: 100_000 },
        { owner: "company", currency: "SEK", net: 50_000 },
        { owner: "personal", currency: "EUR", net: 700 },
      ],
    })),
    getTransactionSummaryOptions: query("summary", () => ({
      currencies: [{ currency: "SEK", income: 30_000, spending: 12_000 }],
    })),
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

const { DayBlock, LifeBlock, MoneyBlock, SessionsBlock } = await import(
  "./side-blocks"
);

const NOW = new Date();
const day = (offset: number) =>
  apiDate(format(addDays(NOW, offset), "yyyy-MM-dd"));

function mount(node: React.ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {node}
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.accounts = [{ id: "a" }];
  api.upcoming = [];
  api.events = [];
  api.nights = [];
  api.sources = [];
  api.sessions = [];
  api.open.mockReset();
});
afterEach(cleanup);

const text = (name: string) =>
  screen.getByRole("region", { name }).textContent?.replace(/\s/g, " ") ?? "";

describe("MoneyBlock", () => {
  const bill = (name: string, offset: number, extra = {}) => ({
    key: name,
    typical_amount: 45_000,
    name,
    kind: "bill",
    date: day(offset),
    amount: 45_000,
    currency: "SEK",
    direction: "debit",
    is_business: false,
    bank_account_id: "acc",
    late: false,
    ...extra,
  });

  it("adds up what is in one currency, with the month beside it", async () => {
    mount(<MoneyBlock now={NOW} />);
    await waitFor(() => expect(text("Money")).toContain("120 kr"));
    expect(text("Money")).toContain("Net worth1 500 kr");
    expect(text("Money")).toContain("300 kr");
    expect(text("Money")).not.toContain("Bills");
  });

  it("lists bills due this week and what's late, not income or later ones", async () => {
    api.upcoming = [
      bill("Power", -3, { late: true }),
      bill("Insurance", 2),
      bill("Salary", 3, { direction: "credit" }),
      bill("Rent", 12),
    ];
    mount(<MoneyBlock now={NOW} />);
    await waitFor(() => expect(text("Money")).toContain("Insurance"));
    expect(text("Money")).toContain("Power");
    expect(text("Money")).not.toContain("Salary");
    expect(text("Money")).not.toContain("Rent");
  });

  it("isn't there without accounts", async () => {
    api.accounts = [];
    const { container } = mount(<MoneyBlock now={NOW} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.innerHTML).toBe("");
  });
});

describe("LifeBlock", () => {
  const event = (title: string, offset: number, extra = {}) => ({
    id: title,
    title,
    happened_on: day(offset),
    ended_on: null,
    precision: "day",
    approximate: false,
    importance: 3,
    sensitivity: "normal",
    ...extra,
  });

  it("tells what's soon, soonest first, and what was lately", async () => {
    api.events = [
      event("Far away", 40),
      event("Trip", 9),
      event("Dentist", 2),
      event("Launch", -1),
      event("Small thing", -1, { importance: 2 }),
      event("Moved", -30),
    ];
    mount(<LifeBlock />);
    await screen.findByText("Trip");
    expect(text("Coming up")).toMatch(/Dentist.*Trip/);
    expect(text("Coming up")).not.toContain("Far away");
    expect(text("Lately")).toMatch(/Launch.*Moved/);
    expect(screen.queryByText("Small thing")).toBeNull();
  });

  it("never shows anything sensitive", async () => {
    api.events = [
      event("Launch", -1),
      ...["private", "relationships", "health", "money"].map((sensitivity) =>
        event(`A ${sensitivity} thing`, -1, { sensitivity }),
      ),
    ];
    mount(<LifeBlock />);
    await screen.findByText("Launch");
    expect(screen.queryByText(/^A .* thing$/)).toBeNull();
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

describe("DayBlock", () => {
  it("says only what was recorded", async () => {
    api.sources = ["desk"];
    mount(<DayBlock now={NOW} />);
    await screen.findByText(/1h 00m at the computer/);
    expect(screen.queryByText(/sle[ep]/i)).toBeNull();
  });
});
