import type {
  ListBankAccountsResponses,
  ListRecurringPaymentsResponses,
  ListSubscriptionsResponses,
  SubscriptionSchema,
} from "@bessel/client";
import { screen, userEvent } from "storybook/test";
import { answer } from "#.storybook/api";
import preview from "#.storybook/preview";
import { ended, fiber, long, pricier, TODAY, trial } from "./examples";
import { SubscriptionDialog } from "./subscription-dialog";
import { SubscriptionFormDialog } from "./subscription-form";
import { SubscriptionsPage } from "./subscriptions-page";

const nothing = () => {};
const showing = (...subscriptions: SubscriptionSchema[]) => [
  answer<ListSubscriptionsResponses[200]>("/v1/subscriptions", {
    subscriptions,
    totals: [
      {
        is_business: false,
        currency: "SEK",
        count: 3,
        per_month: 51_000,
        per_year: 612_000,
      },
      {
        is_business: true,
        currency: "SEK",
        count: 1,
        per_month: 38_100,
        per_year: 457_200,
      },
    ],
  }),
  answer<ListBankAccountsResponses[200]>("/v1/bank-accounts", {
    items: [],
    pagination: { total_count: 0, max_page: 1 },
  }),
  answer<ListRecurringPaymentsResponses[200]>("/v1/recurring", {
    series: [],
    upcoming: [],
    totals: [],
  }),
];

const meta = preview.meta({ component: SubscriptionsPage });

export const EveryKind = meta.story({
  beforeEach: ({ msw }) =>
    msw.use(...showing(fiber, trial, pricier, ended, long)),
  play: async ({ canvas }) => {
    await userEvent.click(await canvas.findByText("Ended (1)"));
    await canvas.findByText("Gamla gymmet");
  },
});

const inDialog = (item: SubscriptionSchema) => () => (
  <SubscriptionDialog
    item={item}
    today={TODAY}
    onEdit={nothing}
    onClose={nothing}
  />
);
const opens = async () => void (await screen.findByRole("dialog"));

export const Terms = meta.story({ render: inDialog(fiber), play: opens });
export const SomethingToCheck = meta.story({
  render: inDialog(pricier),
  play: opens,
});
export const ChargedAfterItEnded = meta.story({
  render: inDialog(ended),
  play: opens,
});
export const LongWords = meta.story({ render: inDialog(long), play: opens });

export const Cancelled = meta.story({
  render: inDialog(fiber),
  play: async () => {
    await userEvent.click(await screen.findByText("I've cancelled it"));
    await screen.findByLabelText("The last day it runs");
  },
});

export const New = meta.story({
  render: () => <SubscriptionFormDialog onClose={nothing} />,
  play: async () => {
    await userEvent.click(await screen.findByText("Save"));
    await screen.findByText("Give it a name.");
  },
});

export const Changing = meta.story({
  render: () => <SubscriptionFormDialog item={fiber} onClose={nothing} />,
  play: async () => {
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    await screen.findByLabelText("How to cancel");
  },
});
