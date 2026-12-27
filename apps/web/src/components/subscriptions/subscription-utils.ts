import type {
  RecurringResponse,
  SubscriptionEvent,
  SubscriptionSchema,
  UpcomingPayment,
} from "@bessel/client";
import { addDays, format, parseISO } from "date-fns";
import { fromApiDate } from "@/lib/local-day";

/** A day in words, with its year only when it isn't this year's. */
export function dayText(day: Date, today: string): string {
  const local = fromApiDate(day);
  const sameYear = format(local, "yyyy") === today.slice(0, 4);
  return format(local, sameYear ? "d MMM" : "d MMM yyyy");
}

const localIso = (day: Date) => format(fromApiDate(day), "yyyy-MM-dd");

/** Whether the last day to cancel is still ahead, close, or gone. */
export function actBy(
  event: SubscriptionEvent,
  today: string,
): "none" | "later" | "soon" | "missed" {
  if (!event.act_by) return "none";
  const last = localIso(event.act_by);
  if (last < today) return "missed";
  return last <= format(addDays(parseISO(today), 30), "yyyy-MM-dd")
    ? "soon"
    : "later";
}

export interface Ahead {
  subscription: SubscriptionSchema;
  event: SubscriptionEvent;
}

const actsOn = (event: SubscriptionEvent, today: string) =>
  event.act_by && localIso(event.act_by) >= today
    ? localIso(event.act_by)
    : localIso(event.date);

/** What will change, by the day something has to be done about it. */
export function aheadOf(
  subscriptions: readonly SubscriptionSchema[],
  today: string,
): Ahead[] {
  return subscriptions
    .flatMap((subscription) =>
      subscription.events.map((event) => ({ subscription, event })),
    )
    .sort((a, b) =>
      actsOn(a.event, today).localeCompare(actsOn(b.event, today)),
    );
}

export type SortBy = "cost" | "change" | "name";

export function sorted(
  subscriptions: readonly SubscriptionSchema[],
  by: SortBy,
  today: string,
): SubscriptionSchema[] {
  const change = (item: SubscriptionSchema) =>
    item.events[0] ? actsOn(item.events[0], today) : "9999";
  return [...subscriptions].sort(
    (a, b) =>
      (by === "cost" && b.per_year - a.per_year) ||
      (by === "change" && change(a).localeCompare(change(b))) ||
      a.name.localeCompare(b.name),
  );
}

export function noticeText(item: SubscriptionSchema): string | null {
  const { notice_count: count, notice_unit: unit } = item;
  if (!count || !unit) return null;
  return `${count} ${count === 1 ? unit.slice(0, -1) : unit}`;
}

/** "12 subscriptions", and what needs an answer. */
export function summaryOf(items: readonly SubscriptionSchema[]): string {
  const running = items.filter((item) => item.state !== "ended");
  const asking = running.filter((item) => item.unsure).length;
  const count = `${running.length} ${running.length === 1 ? "subscription" : "subscriptions"}`;
  return asking ? `${count}, ${asking} to check` : count;
}

export type NextPayment = Omit<UpcomingPayment, "kind" | "bank_account_id">;

/** What is drawn in the next days: subscriptions by their terms, everything else as detected. */
export function nextPayments(
  items: readonly SubscriptionSchema[],
  recurring: RecurringResponse | undefined,
  today: string,
  days: number,
): NextPayment[] {
  const last = format(addDays(parseISO(today), days - 1), "yyyy-MM-dd");
  const known = new Set(
    recurring?.series.filter((s) => s.subscription_id).map((s) => s.key),
  );
  const mine = items.flatMap((item) =>
    item.next_charge && item.next_amount && localIso(item.next_charge) <= last
      ? [
          {
            key: item.id,
            typical_amount: item.next_amount,
            name: item.name,
            date: item.next_charge,
            amount: item.next_amount,
            currency: item.currency,
            direction: "debit" as const,
            is_business: item.is_business,
            late: false,
          },
        ]
      : [],
  );
  const others = (recurring?.upcoming ?? []).filter((p) => !known.has(p.key));
  return [...mine, ...others].sort((a, b) => +a.date - +b.date);
}

/** "129,50" or "1 200" as minor units; null when it isn't an amount. */
export function toMinor(text: string): number | null {
  const clean = text.replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(clean)
    ? Math.round(Number(clean) * 100)
    : null;
}

export const fromMinor = (minor: number) =>
  (minor / 100).toFixed(minor % 100 ? 2 : 0).replace(".", ",");
