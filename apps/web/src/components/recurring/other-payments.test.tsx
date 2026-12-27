// @vitest-environment jsdom
import type { RecurringSeriesSchema } from "@bessel/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { addDays, format } from "date-fns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiDate } from "@/lib/local-day";

const api = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  listRecurringPaymentsQueryKey: () => [{ _id: "listRecurringPayments" }],
  listBankAccountsOptions: () => ({
    queryKey: ["accounts"],
    queryFn: async () => ({ items: [{ id: "acc", name: "Lönekonto" }] }),
  }),
  createRecurringReview: api.create,
  updateRecurringReview: api.update,
  deleteRecurringReview: api.remove,
}));

const { OtherPayments } = await import("./other-payments");

const day = (offset: number) =>
  apiDate(format(addDays(new Date(), offset), "yyyy-MM-dd"));

function series(
  name: string,
  fields: Partial<RecurringSeriesSchema> = {},
): RecurringSeriesSchema {
  return {
    key: `debit|SEK|personal|${name.toLowerCase()}`,
    review_id: null,
    subscription_id: null,
    decision: null,
    name,
    detected_name: name,
    kind: "bill",
    cadence: "monthly",
    currency: "SEK",
    direction: "debit",
    is_business: false,
    bank_account_id: "acc",
    logo_url: null,
    typical_amount: 45_000,
    variable: false,
    monthly_amount: 45_000,
    count: 5,
    first_date: day(-150),
    last_date: day(-25),
    last_amount: 45_000,
    status: "active",
    next_date: day(5),
    next_amount: 45_000,
    price_changes: [],
    ...fields,
  };
}

const keep = vi.fn();
const mount = (...list: RecurringSeriesSchema[]) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OtherPayments
        series={list}
        today={format(new Date(), "yyyy-MM-dd")}
        onKeep={keep}
      />
    </QueryClientProvider>,
  );
const pick = async (name: string, item: string) => {
  const trigger = screen.getByRole("button", { name: `More for ${name}` });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByText(item));
};

beforeEach(() => {
  api.create.mockReset().mockResolvedValue({ data: {} });
  api.update.mockReset().mockResolvedValue({ data: {} });
  api.remove.mockReset().mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe("OtherPayments", () => {
  it("shows money out apart from income, with what changed", async () => {
    mount(
      series("Hemförsäkring"),
      series("Streamio", {
        kind: "subscription",
        typical_amount: 12_900,
        price_changes: [
          { date: day(-25), old_amount: 9_900, new_amount: 12_900 },
        ],
      }),
      series("Lön", { kind: "income", direction: "credit" }),
    );

    const under = (title: string) =>
      within(screen.getByText(title).closest("section") as HTMLElement);
    const out = under("Other payments that repeat");
    expect(out.getByText("Hemförsäkring")).toBeTruthy();
    expect(out.getByText(/Up from/)).toBeTruthy();
    expect(out.queryByText("Lön")).toBeNull();
    expect(under("Income").getByText("Lön")).toBeTruthy();
    expect(
      await screen.findAllByText(/Monthly - Lönekonto - due/),
    ).toHaveLength(3);
  });

  it("dismisses a series by its key and amount", async () => {
    mount(series("Matbutiken"));
    await pick("Matbutiken", "Not recurring");

    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0][0].body).toEqual({
      key: "debit|SEK|personal|matbutiken",
      typical_amount: 45_000,
      decision: "dismissed",
    });
  });

  it("changes a reviewed series rather than adding a second review", async () => {
    mount(series("Gym", { review_id: "r1", decision: "confirmed" }));
    await pick("Gym", "Undo my changes");

    await waitFor(() => expect(api.remove).toHaveBeenCalled());
    expect(api.remove.mock.calls[0][0].path).toEqual({ review_id: "r1" });
    expect(api.create).not.toHaveBeenCalled();
  });

  it("offers to keep money out as a subscription, never income", async () => {
    mount(series("Gym"), series("Lön", { direction: "credit" }));
    await pick("Gym", "Keep as a subscription");
    expect(keep.mock.calls[0][0].name).toBe("Gym");

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "More for Lön" }),
      { button: 0, ctrlKey: false },
    );
    await screen.findByText("Not recurring");
    expect(screen.queryByText("Keep as a subscription")).toBeNull();
  });
});
