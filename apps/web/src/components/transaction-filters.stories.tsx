import type { BankAccountSchema, CategorySchema } from "@bessel/client";
import { screen } from "storybook/test";
import preview from "#.storybook/preview";
import { TransactionFiltersBar } from "./transaction-filters";

const stamps = {
  created_at: new Date("2026-09-01T08:00:00Z"),
  modified_at: null,
};

const account = (id: string, name: string): BankAccountSchema => ({
  ...stamps,
  id,
  name,
  currency: "SEK",
  base_balance: 0,
  subtype: "checking",
  is_business: false,
  include_in_net_worth: true,
  current_balance: 125_000,
});

const category = (
  id: string,
  name: string,
  parent_id: string | null,
): CategorySchema => ({
  ...stamps,
  id,
  name,
  slug: id,
  color: "#4986e7",
  rule_count: 0,
  excluded: false,
  income: false,
  parent_id,
  transaction_count: 4,
});

const meta = preview.meta({
  component: TransactionFiltersBar,
  args: {
    filters: {},
    onFiltersChange: () => {},
    accounts: [account("a", "Everyday"), account("b", "Savings")],
    categories: [
      category("home", "Home", null),
      category("rent", "Rent", "home"),
      category("power", "Electricity and district heating", "home"),
    ],
    tags: ["holiday", "a tag with rather a lot of words in it"],
    toReviewCount: 12,
  },
  decorators: [
    (Story) => (
      <div className="@container">
        <Story />
      </div>
    ),
  ],
});

/** The chips scroll sideways, so bring one into view before pressing it, as a thumb would. */
async function open(
  canvas: { getByText: (text: string) => HTMLElement },
  text: string,
) {
  const chip = canvas.getByText(text);
  chip.scrollIntoView({ inline: "nearest" });
  chip.click();
  await screen.findByRole("dialog");
}

export const Idle = meta.story();

export const Filtered = meta.story({
  args: {
    filters: { bank_account_id: ["a"], search: "coffee", to_review: true },
  },
});

export const Accounts = meta.story({
  play: ({ canvas }) => open(canvas, "Account"),
});

export const Categories = meta.story({
  play: ({ canvas }) => open(canvas, "Category"),
});

export const MoreFilters = meta.story({
  play: ({ canvas }) => open(canvas, "More filters"),
});
