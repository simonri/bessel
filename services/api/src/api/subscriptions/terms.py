"""What a subscription's terms mean on a given day: its price, its next payment, what changes, and the last day to leave."""

import math
from collections.abc import Sequence
from datetime import date, timedelta

from dateutil.relativedelta import relativedelta

from api.models.subscription import NoticeUnit, Subscription
from api.models.transaction import TransactionDirection
from api.recurring.detection import RecurringCadence
from api.subscriptions.schemas import EventKind, IssueKind, PriceStep, SubscriptionEvent, SubscriptionIssue, SubscriptionState
from api.transactions.repository import RecurringRow

PER_YEAR = {RecurringCadence.weekly: 52, RecurringCadence.monthly: 12, RecurringCadence.quarterly: 4, RecurringCadence.yearly: 1}
_STEP = {
  RecurringCadence.weekly: relativedelta(weeks=1),
  RecurringCadence.monthly: relativedelta(months=1),
  RecurringCadence.quarterly: relativedelta(months=3),
  RecurringCadence.yearly: relativedelta(years=1),
}
# How far a payment may be from the price, as a share of it.
EXACT, LOOSE = 0.02, 0.25
# What follows use can move this much (20 kr) without being worth a word.
SMALL = 20_00
# An invoice for the old price can be paid this long after the new one began.
OLD_PRICE_LINGERS = timedelta(days=45)
# The last invoice can come a little after the end.
LAST_INVOICE = timedelta(days=7)
# Paying two or three invoices at once is no new price.
INVOICES_AT_ONCE = (2, 3)
# When several share the same bank text (an app store), a payment this many times off every price was for something else.
FAR_OFF = 2


def prices_of(subscription: Subscription) -> list[PriceStep]:
  return [PriceStep.model_validate(step) for step in subscription.prices]


def price_on(prices: Sequence[PriceStep], day: date) -> PriceStep:
  return next((step for step in reversed(prices) if step.from_date <= day), prices[0])


def state_on(subscription: Subscription, today: date) -> SubscriptionState:
  if subscription.ends_on:
    return SubscriptionState.ended if subscription.ends_on < today else SubscriptionState.cancelled
  return SubscriptionState.trial if price_on(prices_of(subscription), today).amount == 0 else SubscriptionState.active


def is_payment(subscription: Subscription, *labels: str | None) -> bool:
  texts = [label.casefold() for label in labels if label]
  return any(word.casefold() in text for word in subscription.match for text in texts)


def _times_off(subscription: Subscription, row: RecurringRow) -> float:
  price = price_on(prices_of(subscription), row.transaction_date).amount
  if row.currency != subscription.currency or not price or not row.amount:
    return math.inf
  return max(price / row.amount, row.amount / price)


def payments_of(subscription: Subscription, rows: Sequence[RecurringRow], everyone: Sequence[Subscription]) -> list[RecurringRow]:
  """Its payments among `rows`, in their order. One whose text fits several of `everyone` goes to the nearest in price."""
  others = [other for other in everyone if other.id != subscription.id]
  payments = []
  for row in rows:
    if row.direction != TransactionDirection.debit or not is_payment(subscription, row.name, row.description):
      continue
    if subscription.started_on and row.transaction_date < subscription.started_on:
      continue
    rivals = [_times_off(other, row) for other in others if is_payment(other, row.name, row.description)]
    if not rivals or _times_off(subscription, row) <= min(FAR_OFF, *rivals):
      payments.append(row)
  return payments


def next_charge(subscription: Subscription, last_paid: date | None, today: date) -> date | None:
  anchor = subscription.charged_on or last_paid or subscription.started_on
  if anchor is None:
    return None
  step = _STEP[RecurringCadence(subscription.cadence)]
  # A payment seen has been made: the next one is a step after it.
  count = 1 if anchor == last_paid and subscription.charged_on is None else 0
  while (day := anchor + step * count) < today:
    count += 1
  return None if subscription.ends_on and day > subscription.ends_on else day


def _last_day_to_leave(subscription: Subscription, day: date) -> date | None:
  """The last day to cancel for it to be over before `day`."""
  if subscription.ends_on or (subscription.binding_until and subscription.binding_until > day):
    return None
  notice = subscription.notice_count or 0
  back = relativedelta(months=notice) if subscription.notice_unit == NoticeUnit.months else relativedelta(days=notice)
  return day - back - timedelta(days=1)


def events_after(subscription: Subscription, upcoming: date | None, today: date) -> list[SubscriptionEvent]:
  prices = prices_of(subscription)
  ends = subscription.ends_on
  events = []
  for before, after in zip(prices, prices[1:], strict=False):
    if after.from_date <= today or (ends and after.from_date > ends):
      continue
    events.append(
      SubscriptionEvent(
        kind=EventKind.trial_ends if before.amount == 0 else EventKind.price_change,
        date=after.from_date,
        old_amount=before.amount,
        amount=after.amount,
        approximate=after.approximate,
        act_by=_last_day_to_leave(subscription, after.from_date) if after.amount > before.amount else None,
      )
    )
  if subscription.binding_until and subscription.binding_until >= today and not ends:
    free = subscription.binding_until + timedelta(days=1)
    events.append(
      SubscriptionEvent(
        kind=EventKind.binding_ends,
        date=subscription.binding_until,
        old_amount=None,
        amount=None,
        approximate=False,
        act_by=_last_day_to_leave(subscription, free),
      )
    )
  if upcoming and subscription.cadence == RecurringCadence.yearly and all(event.date != upcoming for event in events):
    price = price_on(prices, upcoming)
    events.append(
      SubscriptionEvent(
        kind=EventKind.renews,
        date=upcoming,
        old_amount=price_on(prices, today).amount,
        amount=price.amount,
        approximate=price.approximate,
        act_by=_last_day_to_leave(subscription, upcoming),
      )
    )
  if ends and ends >= today:
    events.append(SubscriptionEvent(kind=EventKind.ends, date=ends, old_amount=None, amount=None, approximate=False, act_by=None))
  return sorted(events, key=lambda event: event.act_by if event.act_by and event.act_by >= today else event.date)


def _as_agreed(paid: int, step: PriceStep, *, varies: bool) -> bool:
  off = abs(paid - step.amount)
  if off <= (LOOSE if varies or step.approximate else EXACT) * step.amount or (varies and off <= SMALL):
    return True
  return any(abs(paid - step.amount * count) <= EXACT * step.amount * count for count in INVOICES_AT_ONCE)


def issues_with(subscription: Subscription, payments: Sequence[RecurringRow]) -> list[SubscriptionIssue]:
  """What is wrong with the latest payment, unless it has been explained."""
  latest = payments[-1] if payments else None
  if latest is None or (subscription.payments_checked_on and latest.transaction_date <= subscription.payments_checked_on):
    return []
  day = latest.transaction_date
  if subscription.ends_on and day > subscription.ends_on + LAST_INVOICE:
    return [SubscriptionIssue(kind=IssueKind.charged_after_end, date=day, paid=latest.amount, expected=None)]
  if latest.currency != subscription.currency:
    return []
  prices = prices_of(subscription)
  now = price_on(prices, day)
  possible = [now]
  if day - now.from_date <= OLD_PRICE_LINGERS:
    possible.append(price_on(prices, now.from_date - timedelta(days=1)))
  if any(_as_agreed(latest.amount, step, varies=subscription.varies) for step in possible):
    return []
  return [SubscriptionIssue(kind=IssueKind.price_differs, date=day, paid=latest.amount, expected=now.amount)]
