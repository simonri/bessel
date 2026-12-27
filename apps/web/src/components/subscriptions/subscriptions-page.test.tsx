// @vitest-environment jsdom
import type { RecurringResponse, SubscriptionSchema } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiDate } from "@/lib/local-day";
import { ended, fiber, pricier, subscription, TODAY, trial } from "./examples";

const api = vi.hoisted(() => ({
  items: [] as SubscriptionSchema[],
  recurring: { series: [], upcoming: [], totals: [] } as RecurringResponse,
  created: vi.fn(),
  updated: vi.fn(),
  undone: vi.fn(),
  removed: vi.fn(),
  restored: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: api.success, error: api.error },
}));
vi.mock("@bessel/client", async (importOriginal) => {
  const calls = (record: (call: unknown) => unknown) => () => ({
    mutationFn: async (call: unknown) => record(call),
  });
  return {
    ...(await importOriginal<typeof import("@bessel/client")>()),
    listSubscriptionsQueryKey: () => ["subscriptions"],
    listSubscriptionsOptions: () => ({
      queryKey: ["subscriptions"],
      queryFn: async () => ({
        subscriptions: api.items,
        totals: [
          {
            is_business: false,
            currency: "SEK",
            count: 2,
            per_month: 51_000,
            per_year: 612_000,
          },
        ],
      }),
    }),
    listRecurringPaymentsQueryKey: () => ["recurring"],
    listRecurringPaymentsOptions: () => ({
      queryKey: ["recurring"],
      queryFn: async () => api.recurring,
    }),
    listBankAccountsOptions: () => ({
      queryKey: ["accounts"],
      queryFn: async () => ({ items: [] }),
    }),
    createSubscriptionMutation: calls(api.created),
    updateSubscriptionMutation: calls(api.updated),
    undoSubscriptionChangeMutation: calls(api.undone),
    removeSubscriptionMutation: calls(api.removed),
    restoreSubscriptionMutation: calls(api.restored),
  };
});

const { SubscriptionsPage } = await import("./subscriptions-page");

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const write = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function mount(...items: SubscriptionSchema[]) {
  api.items = items;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SubscriptionsPage />
    </QueryClientProvider>,
  );
  if (items[0]) await screen.findAllByText(items[0].name);
}

const list = () => screen.getByText("All").closest("section") as HTMLElement;
const names = () =>
  within(list())
    .getAllByText(/^(Fiberbolaget|Språkappen|Musiktjänsten)$/)
    .map((el) => el.textContent);
const openIn = async (name: string) => {
  fireEvent.click(within(list()).getByText(name));
  return within(await screen.findByRole("dialog"));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 9, 1, 12) });
  for (const value of Object.values(api))
    if (vi.isMockFunction(value)) value.mockReset();
  api.recurring = { series: [], upcoming: [], totals: [] };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SubscriptionsPage", () => {
  it("says what it costs, and what happens in the order to act on it", async () => {
    await mount(fiber, trial, pricier, ended);

    expect(screen.getByText("3 subscriptions, 1 to check")).toBeTruthy();
    expect(screen.getByText("510 kr")).toBeTruthy();
    expect(screen.getByText("6 120 kr")).toBeTruthy();
    const next = within(
      screen.getByText("What happens next").closest("section") as HTMLElement,
    );
    expect(next.getAllByRole("button").map((row) => row.textContent)).toEqual([
      expect.stringMatching(/Språkappen.*Cancel by 2 Oct$/),
      expect.stringMatching(/Fiberbolaget.*Cancel by 30 Jun 2027$/),
    ]);
    expect(screen.queryByText("Gamla gymmet")).toBeNull();
    click("Ended (1)");
    expect(screen.getByText("Gamla gymmet")).toBeTruthy();
  });

  it("puts what must be cancelled first before what happens first", async () => {
    const renews = (date: string, act_by: string | null) => [
      {
        kind: "renews" as const,
        date: apiDate(date),
        act_by: act_by ? apiDate(act_by) : null,
        old_amount: null,
        amount: 12_900,
        approximate: false,
      },
    ];
    await mount(
      subscription("Later", { events: renews("2026-11-01", null) }),
      subscription("Sooner", { events: renews("2026-12-31", "2026-10-20") }),
    );
    const next = screen.getByText("What happens next").closest("section");
    expect(
      within(next as HTMLElement)
        .getAllByText(/^(Later|Sooner)$/)
        .map((el) => el.textContent),
    ).toEqual(["Sooner", "Later"]);
  });

  it("sorts by cost, by what happens first and by name", async () => {
    await mount(trial, pricier, fiber);
    expect(names()).toEqual(["Fiberbolaget", "Musiktjänsten", "Språkappen"]);
    fireEvent.click(screen.getByText("Next change"));
    expect(names()).toEqual(["Språkappen", "Fiberbolaget", "Musiktjänsten"]);
    fireEvent.click(screen.getByText("Name"));
    expect(names()).toEqual(["Fiberbolaget", "Musiktjänsten", "Språkappen"]);
  });

  it("settles a question and a new price with one press each", async () => {
    await mount(pricier);
    await openIn("Musiktjänsten");

    click("That's right");
    await waitFor(() =>
      expect(api.updated.mock.lastCall?.[0]).toEqual({
        path: { subscription_id: "musiktjänsten" },
        body: { unsure: null },
      }),
    );
    await waitFor(() => expect(api.success).toHaveBeenCalledTimes(1));
    click("It's the new price");
    await waitFor(() =>
      expect(api.updated.mock.lastCall?.[0].body).toEqual({
        payments_checked_on: apiDate("2026-09-14"),
        prices: [
          ...pricier.prices,
          { from_date: apiDate("2026-09-14"), amount: 13_900 },
        ],
      }),
    );
  });

  it("keeps the agreed price when the odd payment is fine", async () => {
    await mount(pricier);
    await openIn("Musiktjänsten");
    click("It's fine");
    await waitFor(() =>
      expect(api.updated.mock.lastCall?.[0].body).toEqual({
        payments_checked_on: apiDate("2026-09-14"),
      }),
    );
  });

  it("writes down that it's cancelled, from its next payment day", async () => {
    await mount(fiber);
    await openIn("Fiberbolaget");
    click("I've cancelled it");
    click("Save");
    await waitFor(() =>
      expect(api.updated.mock.lastCall?.[0].body).toEqual({
        ends_on: apiDate("2026-10-14"),
      }),
    );
  });

  it("undoes the latest change only, and takes back what was removed", async () => {
    const [latest, added] = pricier.changes;
    const earlier = { ...latest, at: new Date("2026-09-30T05:30:00Z") };
    await mount({ ...pricier, changes: [latest, earlier, added] });
    const shown = await openIn("Musiktjänsten");
    expect(
      shown.getAllByText(/You changed price, day it's charged/),
    ).toHaveLength(2);
    expect(shown.getByText(/Claude added it - The receipt/)).toBeTruthy();
    expect(shown.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    click("Undo");
    await waitFor(() => expect(api.undone).toHaveBeenCalledTimes(1));

    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Take off the list" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    click("Take off the list");
    await waitFor(() => expect(api.success).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
    api.success.mock.lastCall?.[1].action.onClick();
    await waitFor(() =>
      expect(api.restored.mock.calls[0][0]).toEqual({
        path: { subscription_id: "musiktjänsten" },
      }),
    );
  });

  it("adds one with its later price and notice", async () => {
    await mount();
    await screen.findByText("No subscriptions yet");
    click("Add");
    write("Name", " Telefonen ");
    write("Price 1", "1 109,50");
    click("Add a later price");
    write("Price 2", "199 kr");
    write("Notice to cancel", "2");
    click("Save");
    expect(screen.getByRole("alert").textContent).toMatch(/as a number/);
    expect(api.created).not.toHaveBeenCalled();
    write("Price 2", "199");
    click("Save");

    await waitFor(() => expect(api.created).toHaveBeenCalledTimes(1));
    expect(api.created.mock.calls[0][0].body).toMatchObject({
      name: "Telefonen",
      currency: "SEK",
      cadence: "monthly",
      prices: [
        { from_date: apiDate(TODAY), amount: 110_950 },
        { from_date: apiDate("2027-10-01"), amount: 19_900 },
      ],
      notice_count: 2,
      notice_unit: "months",
      ends_on: null,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the form and says why when it can't be saved", async () => {
    api.updated.mockRejectedValue({ detail: "No such currency" });
    await mount(fiber);
    await openIn("Fiberbolaget");
    click("Change");
    await screen.findByLabelText("Name");
    expect((screen.getByLabelText("Price 2") as HTMLInputElement).value).toBe(
      "459",
    );
    click("Save");
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("No such currency"),
    );
    // Saving without touching anything sends the same terms back.
    expect(api.updated.mock.calls[0][0].body).toMatchObject({
      prices: fiber.prices,
      notice_count: 1,
      terms: fiber.terms,
      match: fiber.match,
    });
  });

  it("shows a payment once, by the subscription's terms, beside the other bills", async () => {
    const series = {
      key: "gym",
      review_id: null,
      subscription_id: "fiberbolaget",
      decision: null,
      name: "FIBER AB",
      detected_name: "FIBER AB",
      kind: "bill" as const,
      cadence: "monthly" as const,
      currency: "SEK",
      direction: "debit" as const,
      is_business: false,
      bank_account_id: "a",
      logo_url: null,
      typical_amount: 38_100,
      variable: false,
      monthly_amount: 38_100,
      count: 3,
      first_date: apiDate("2026-07-14"),
      last_date: apiDate("2026-09-14"),
      last_amount: 38_100,
      status: "active" as const,
      next_date: apiDate("2026-10-14"),
      next_amount: 38_100,
      price_changes: [],
    };
    const due = {
      kind: "bill" as const,
      bank_account_id: "a",
      typical_amount: 38_100,
      date: apiDate("2026-10-14"),
      amount: 38_100,
      currency: "SEK",
      direction: "debit" as const,
      is_business: false,
      late: false,
    };
    api.recurring = {
      totals: [],
      series: [
        series,
        {
          ...series,
          key: "el",
          name: "ELBOLAGET",
          detected_name: "EL AB",
          subscription_id: null,
        },
      ],
      upcoming: [
        { ...due, key: "gym", name: "FIBER AB" },
        { ...due, key: "el", name: "ELBOLAGET" },
      ],
    };
    await mount(
      fiber,
      subscription("Långt bort", { next_charge: apiDate("2027-05-01") }),
    );
    const soon = await screen.findByLabelText(/^Next \d+ days$/);
    expect(within(soon).getByText("Fiberbolaget")).toBeTruthy();
    expect(within(soon).getByText("ELBOLAGET")).toBeTruthy();
    expect(within(soon).queryByText("Långt bort")).toBeNull();
    expect(screen.queryByText("FIBER AB")).toBeNull();

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More for ELBOLAGET" }),
      { button: 0, ctrlKey: false },
    );
    fireEvent.click(await screen.findByText("Keep as a subscription"));
    await screen.findByLabelText("Name");
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe(
      "ELBOLAGET",
    );
    click("Save");
    await waitFor(() => expect(api.created).toHaveBeenCalled());
    expect(api.created.mock.calls[0][0].body).toMatchObject({
      match: ["EL AB"],
      prices: [{ from_date: apiDate("2026-07-14"), amount: 38_100 }],
    });
  });
});
