import type { SubscriptionSchema } from "@bessel/client";
import { apiDate } from "@/lib/local-day";

/** Made-up subscriptions for stories and tests, as seen on 1 October 2026. */
export const TODAY = "2026-10-01";

const payment = (date: Date, amount: number) => ({
  transaction_id: date.toISOString(),
  date,
  amount,
  currency: "SEK",
});

export function subscription(
  name: string,
  fields: Partial<SubscriptionSchema> = {},
): SubscriptionSchema {
  return {
    id: name.toLowerCase(),
    name,
    is_business: false,
    currency: "SEK",
    cadence: "monthly",
    prices: [
      { from_date: apiDate("2026-01-01"), amount: 12_900, approximate: false },
    ],
    varies: false,
    started_on: null,
    charged_on: null,
    binding_until: null,
    notice_count: null,
    notice_unit: null,
    ends_on: null,
    payment_method: null,
    how_to_cancel: null,
    cancel_url: null,
    terms: null,
    sources: [],
    unsure: null,
    match: [name.toLowerCase()],
    state: "active",
    amount: 12_900,
    approximate: false,
    per_month: 12_900,
    per_year: 154_800,
    next_charge: apiDate("2026-10-14"),
    next_amount: 12_900,
    events: [],
    issues: [],
    payments: [],
    paid_total: 0,
    paid_count: 0,
    paid_since: null,
    changes: [
      {
        at: new Date("2026-09-30T05:00:00Z"),
        by: "assistant",
        fields: [],
        why: "The order confirmation",
      },
    ],
    ...fields,
  };
}

export const fiber = subscription("Fiberbolaget", {
  prices: [
    { from_date: apiDate("2026-08-01"), amount: 38_100, approximate: false },
    { from_date: apiDate("2027-08-01"), amount: 45_900, approximate: true },
  ],
  amount: 38_100,
  per_month: 38_100,
  per_year: 457_200,
  next_amount: 38_100,
  notice_count: 1,
  notice_unit: "months",
  payment_method: "Invoice by mail",
  how_to_cancel: "Write to them on their site, under My pages.",
  cancel_url: "https://example.com/my-pages",
  terms: "An invoice on paper costs 29 kr.",
  sources: [
    { label: "The order confirmation from 14 July", url: null },
    { label: "Their prices", url: "https://example.com/prices" },
  ],
  events: [
    {
      kind: "price_change",
      date: apiDate("2027-08-01"),
      act_by: apiDate("2027-06-30"),
      old_amount: 38_100,
      amount: 45_900,
      approximate: true,
    },
  ],
  payments: [
    payment(apiDate("2026-09-14"), 38_100),
    payment(apiDate("2026-08-14"), 38_100),
  ],
  paid_total: 76_200,
  paid_count: 2,
  paid_since: apiDate("2026-08-14"),
});

export const trial = subscription("Språkappen", {
  state: "trial",
  cadence: "yearly",
  amount: 0,
  per_month: 0,
  per_year: 0,
  prices: [
    { from_date: apiDate("2026-09-26"), amount: 0, approximate: false },
    { from_date: apiDate("2026-10-03"), amount: 143_900, approximate: false },
  ],
  next_charge: apiDate("2026-10-03"),
  next_amount: 143_900,
  events: [
    {
      kind: "trial_ends",
      date: apiDate("2026-10-03"),
      act_by: apiDate("2026-10-02"),
      old_amount: 0,
      amount: 143_900,
      approximate: false,
    },
  ],
});

export const pricier = subscription("Musiktjänsten", {
  unsure: "Is this the family plan?",
  issues: [
    {
      kind: "price_differs",
      date: apiDate("2026-09-14"),
      paid: 13_900,
      expected: 12_900,
    },
  ],
  payments: [payment(apiDate("2026-09-14"), 13_900)],
  paid_total: 13_900,
  paid_count: 1,
  paid_since: apiDate("2026-09-14"),
  changes: [
    {
      at: new Date("2026-09-30T06:00:00Z"),
      by: "user",
      fields: ["prices", "charged_on"],
      why: null,
    },
    {
      at: new Date("2026-09-30T05:00:00Z"),
      by: "assistant",
      fields: [],
      why: "The receipt",
    },
  ],
});

export const ended = subscription("Gamla gymmet", {
  state: "ended",
  ends_on: apiDate("2026-09-01"),
  next_charge: null,
  next_amount: null,
  issues: [
    {
      kind: "charged_after_end",
      date: apiDate("2026-09-28"),
      paid: 39_900,
      expected: null,
    },
  ],
});

export const long = subscription("Unbroken".repeat(12), {
  ...fiber,
  id: "long",
  name: "Unbroken".repeat(12),
  is_business: true,
  unsure: "w".repeat(90),
  how_to_cancel: "x".repeat(200),
  payment_method: "y".repeat(90),
  terms: "z".repeat(200),
  sources: [{ label: "v".repeat(90), url: "https://example.com" }],
});
