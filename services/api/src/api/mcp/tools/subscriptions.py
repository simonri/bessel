from datetime import date
from typing import Annotated, Any
from uuid import UUID

from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import Field, ValidationError

from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.dates import TimezoneParam, resolve_timezone, today_in
from api.mcp.tools.common import ToolSpec, read, write
from api.models.subscription import ChangedBy, NoticeUnit
from api.recurring.detection import RecurringCadence
from api.subscriptions.schemas import (
  EventKind,
  IssueKind,
  PriceStep,
  SubscriptionCreate,
  SubscriptionSchema,
  SubscriptionSource,
  SubscriptionState,
  SubscriptionUpdate,
)
from api.subscriptions.service import subscription_service


def _units(minor: int) -> float:
  return round(minor / 100, 2)


class Price(Schema):
  from_date: date = Field(description="The first day it costs this.")
  amount: float = Field(ge=0, description="Per payment in currency units, fees included. 0 in a free trial.")
  approximate: bool = Field(default=False, description="Not promised anywhere.")


class Change(Schema):
  kind: EventKind
  date: date
  old_amount: float | None
  amount: float | None
  approximate: bool
  act_by: date | None = Field(description="The last day to cancel to avoid it.")


class Problem(Schema):
  kind: IssueKind
  date: date
  paid: float
  expected: float | None


class KnownSubscription(Schema):
  id: UUID
  name: str
  company: bool
  state: SubscriptionState
  currency: str
  cadence: RecurringCadence
  amount: float = Field(description="What a payment is today.")
  per_month: float
  per_year: float
  prices: list[Price]
  varies: bool
  next_charge: date | None
  next_amount: float | None
  changes_ahead: list[Change] = Field(description="Soonest first.")
  problems: list[Problem] = Field(description="Payments that aren't what was agreed.")
  started_on: date | None
  binding_until: date | None
  notice_count: int | None
  notice_unit: NoticeUnit | None
  ends_on: date | None
  payment_method: str | None
  how_to_cancel: str | None
  cancel_url: str | None
  terms: str | None
  sources: list[SubscriptionSource]
  unsure: str | None = Field(description="What the user hasn't confirmed yet.")
  match: list[str]
  last_paid: date | None = Field(description="The latest payment seen. Accounts imported by hand can be weeks behind.")
  paid_total: float
  set_by_user: list[str] = Field(description="Fields the user has changed: leave them unless the user says otherwise.")


class CostTotal(Schema):
  company: bool
  currency: str
  count: int
  per_month: float
  per_year: float


class Subscriptions(Schema):
  subscriptions: list[KnownSubscription]
  totals: list[CostTotal] = Field(description="Of running ones at today's prices; currencies are never added together.")
  removed: list[str] = Field(description="Taken off the list by the user: never add them again.")


class SubscriptionTerms(Schema):
  """Leave out what you don't know or don't change; null empties a field. A new one needs name, currency, cadence and prices."""

  name: str | None = None
  company: bool | None = Field(default=None, description="Paid by the user's company.")
  currency: str | None = Field(default=None, description="The one it is charged in.")
  cadence: RecurringCadence | None = None
  prices: list[Price] | None = Field(default=None, description="Every step known, past and coming; replaces the earlier list.")
  varies: bool | None = Field(default=None, description="Follows an exchange rate or use.")
  started_on: date | None = None
  charged_on: date | None = Field(default=None, description="Any day it is charged or due.")
  binding_until: date | None = None
  notice_count: int | None = None
  notice_unit: NoticeUnit | None = None
  ends_on: date | None = Field(default=None, description="Its last day, only once really cancelled.")
  payment_method: str | None = Field(default=None, description="'Invoice by mail', 'Klarna card'.")
  how_to_cancel: str | None = Field(default=None, description="The steps, in the user's language.")
  cancel_url: str | None = Field(default=None, description="The company's own page, never a link out of a mail.")
  terms: str | None = Field(default=None, description="Anything else worth knowing.")
  sources: list[SubscriptionSource] | None = Field(default=None, description="Replaces the earlier list.")
  unsure: str | None = Field(default=None, description="What the user should confirm, as one question in their language.")
  match: list[str] | None = Field(default=None, description="Words in the bank text of its transactions, and of no others.")
  payments_checked_on: date | None = Field(default=None, description="Problems up to this day are explained.")


def _known(item: SubscriptionSchema) -> KnownSubscription:
  same = item.model_dump(include=set(KnownSubscription.model_fields) & set(SubscriptionSchema.model_fields) - {"prices"})
  return KnownSubscription(
    **same
    | {
      "amount": _units(item.amount),
      "per_month": _units(item.per_month),
      "per_year": _units(item.per_year),
      "next_amount": None if item.next_amount is None else _units(item.next_amount),
      "paid_total": _units(item.paid_total),
    },
    company=item.is_business,
    prices=[Price(from_date=step.from_date, amount=_units(step.amount), approximate=step.approximate) for step in item.prices],
    changes_ahead=[
      Change(
        kind=event.kind,
        date=event.date,
        old_amount=None if event.old_amount is None else _units(event.old_amount),
        amount=None if event.amount is None else _units(event.amount),
        approximate=event.approximate,
        act_by=event.act_by,
      )
      for event in item.events
    ],
    problems=[
      Problem(kind=issue.kind, date=issue.date, paid=_units(issue.paid), expected=None if issue.expected is None else _units(issue.expected))
      for issue in item.issues
    ],
    last_paid=item.payments[0].date if item.payments else None,
    set_by_user=sorted({field for change in item.changes if change.by == ChangedBy.user for field in change.fields}),
  )


def _checked[T: Schema](schema: type[T], values: dict[str, Any]) -> T:
  try:
    return schema.model_validate(values)
  except ValidationError as error:
    problems = (": ".join((".".join(str(part) for part in e["loc"]) or "terms", e["msg"])) for e in error.errors())
    raise ToolError("; ".join(problems)) from None


async def get_subscriptions(ctx: Context, include_ended: bool = False, timezone: TimezoneParam = None) -> Subscriptions:
  """The user's subscriptions and contracts with their terms: the price now and later, trials, binding and notice, the
  last day to cancel (`act_by`), payments that differ from what was agreed, and what it all costs a month and a year."""
  async with user_session(ctx) as (session, user):
    found = await subscription_service.overview(session, user, today_in(resolve_timezone(user, timezone)))
    removed = await subscription_service.removed_names(session, user)
  return Subscriptions(
    subscriptions=[_known(item) for item in found.subscriptions if include_ended or item.state != SubscriptionState.ended],
    totals=[
      CostTotal(company=total.is_business, currency=total.currency, count=total.count, per_month=_units(total.per_month), per_year=_units(total.per_year))
      for total in found.totals
    ],
    removed=removed,
  )


async def save_subscription(
  ctx: Context,
  subscription: SubscriptionTerms,
  why: Annotated[str, Field(min_length=1, max_length=300, description="What showed it; the user sees it.")],
  subscription_id: Annotated[UUID | None, Field(description="To change one.")] = None,
  timezone: TimezoneParam = None,
) -> KnownSubscription:
  """Add a subscription or contract the user pays for, or change what is known about one. Look in get_subscriptions first.
  Only what a source says: put guesses in `unsure`. This records terms; it cancels and pays nothing."""
  values = subscription.model_dump(exclude_unset=True, exclude={"prices", "company"})
  if subscription.prices is not None:
    values["prices"] = [
      PriceStep(from_date=price.from_date, amount=round(price.amount * 100), approximate=price.approximate).model_dump() for price in subscription.prices
    ]
  if subscription.company is not None:
    values["is_business"] = subscription.company
  async with user_session(ctx) as (session, user):
    today = today_in(resolve_timezone(user, timezone))
    if subscription_id:
      saved = await subscription_service.update(session, user, subscription_id, _checked(SubscriptionUpdate, values), today, by=ChangedBy.assistant, why=why)
    else:
      missing = [name for name in ("name", "currency", "cadence", "prices") if values.get(name) is None]
      if missing:
        raise ToolError(f"A new subscription needs {', '.join(missing)}.")
      new = _checked(SubscriptionCreate, {name: value for name, value in values.items() if value is not None and name != "payments_checked_on"})
      saved = await subscription_service.create(session, user, new, today, by=ChangedBy.assistant, why=why)
      if subscription.payments_checked_on:
        checked = SubscriptionUpdate(payments_checked_on=subscription.payments_checked_on)
        saved = await subscription_service.update(session, user, saved.id, checked, today, by=ChangedBy.assistant, why=why)
  return _known(saved)


TOOLS: list[ToolSpec] = [
  read(get_subscriptions, "Subscriptions", open_world=True),
  write(save_subscription, "Save a subscription", overwrites=True),
]
