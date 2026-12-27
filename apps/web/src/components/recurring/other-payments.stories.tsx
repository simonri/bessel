import type {
  ListBankAccountsResponses,
  RecurringSeriesSchema,
} from "@bessel/client";
import { screen, userEvent } from "storybook/test";
import { answer } from "#.storybook/api";
import preview from "#.storybook/preview";
import { apiDate } from "@/lib/local-day";
import { OtherPayments } from "./other-payments";

const series = (
  name: string,
  fields: Partial<RecurringSeriesSchema> = {},
): RecurringSeriesSchema => ({
  key: name,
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
  bank_account_id: "a",
  logo_url: null,
  typical_amount: 45_000,
  variable: false,
  monthly_amount: 45_000,
  count: 5,
  first_date: apiDate("2026-05-10"),
  last_date: apiDate("2026-09-10"),
  last_amount: 45_000,
  status: "active",
  next_date: apiDate("2026-10-10"),
  next_amount: 45_000,
  price_changes: [],
  ...fields,
});

const meta = preview.meta({
  component: OtherPayments,
  args: {
    today: "2026-10-01",
    onKeep: () => {},
    series: [
      series("Home insurance"),
      series("Unbroken".repeat(12)),
      series("Salary", { kind: "income", direction: "credit" }),
      series("Old gym", { status: "ended", next_date: null }),
    ],
  },
  beforeEach: ({ msw }) =>
    msw.use(
      answer<ListBankAccountsResponses[200]>("/v1/bank-accounts", {
        items: [],
        pagination: { total_count: 0, max_page: 1 },
      }),
    ),
});

export const Renaming = meta.story({
  play: async () => {
    await userEvent.click(
      await screen.findByRole("button", { name: "More for Home insurance" }),
    );
    await screen.findByText("Keep as a subscription");
    await userEvent.click(await screen.findByText(/^Rename/));
    await screen.findByRole("dialog");
  },
});
