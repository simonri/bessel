from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import Date

from api.common.repository.base import without_required_nulls
from api.common.utils import utc_now
from api.exceptions import ConflictError, ResourceNotFound
from api.models.subscription import ChangedBy, Subscription
from api.models.user import User
from api.postgres import AsyncSession
from api.recurring.detection import RecurringCadence
from api.subscriptions import terms
from api.subscriptions.repository import SubscriptionRepository
from api.subscriptions.schemas import (
  SubscriptionChange,
  SubscriptionCreate,
  SubscriptionPayment,
  SubscriptionSchema,
  SubscriptionsResponse,
  SubscriptionState,
  SubscriptionTotal,
  SubscriptionUpdate,
)
from api.transactions.repository import RecurringRow, TransactionRepository

HISTORY = timedelta(days=5 * 366)
SHOWN_PAYMENTS = 12
KEPT_CHANGES = 30


def _shown(subscription: Subscription, rows: Sequence[RecurringRow], everyone: Sequence[Subscription], today: date) -> SubscriptionSchema:
  payments = terms.payments_of(subscription, rows, everyone)
  in_currency = [row for row in payments if row.currency == subscription.currency]
  prices = terms.prices_of(subscription)
  price = terms.price_on(prices, today)
  upcoming = terms.next_charge(subscription, payments[-1].transaction_date if payments else None, today)
  per_year = price.amount * terms.PER_YEAR[RecurringCadence(subscription.cadence)]
  own = {name: getattr(subscription, name) for name in SubscriptionCreate.model_fields if name != "prices"}
  return SubscriptionSchema(
    **own,
    id=subscription.id,
    prices=prices,
    state=terms.state_on(subscription, today),
    amount=price.amount,
    approximate=price.approximate,
    per_month=round(per_year / 12),
    per_year=per_year,
    next_charge=upcoming,
    next_amount=terms.price_on(prices, upcoming).amount if upcoming else None,
    events=terms.events_after(subscription, upcoming, today),
    issues=terms.issues_with(subscription, payments),
    payments=[
      SubscriptionPayment(transaction_id=row.id, date=row.transaction_date, amount=row.amount, currency=row.currency)
      for row in reversed(payments[-SHOWN_PAYMENTS:])
    ],
    paid_total=sum(row.amount for row in in_currency),
    paid_count=len(in_currency),
    paid_since=in_currency[0].transaction_date if in_currency else None,
    changes=[
      SubscriptionChange(at=change["at"], by=change["by"], fields=sorted(change["before"]), why=change["why"]) for change in reversed(subscription.changes)
    ],
  )


def _totals(shown: Sequence[SubscriptionSchema]) -> list[SubscriptionTotal]:
  totals: dict[tuple[bool, str], SubscriptionTotal] = {}
  for item in shown:
    if item.state == SubscriptionState.ended:
      continue
    total = totals.setdefault(
      (item.is_business, item.currency), SubscriptionTotal(is_business=item.is_business, currency=item.currency, count=0, per_month=0, per_year=0)
    )
    total.count += 1
    total.per_year += item.per_year
  for total in totals.values():
    total.per_month = round(total.per_year / 12)
  return sorted(totals.values(), key=lambda total: (total.is_business, -total.per_year, total.currency))


class SubscriptionService:
  async def overview(self, session: AsyncSession, user: User, today: date) -> SubscriptionsResponse:
    subscriptions = await SubscriptionRepository.from_session(session).of_user(user.id)
    rows = await self._rows(session, user, today) if subscriptions else []
    shown = [_shown(subscription, rows, subscriptions, today) for subscription in subscriptions]
    shown.sort(key=lambda item: item.state == SubscriptionState.ended)
    return SubscriptionsResponse(subscriptions=shown, totals=_totals(shown))

  async def removed_names(self, session: AsyncSession, user: User) -> list[str]:
    return [subscription.name for subscription in await SubscriptionRepository.from_session(session).removed(user.id)]

  async def create(
    self, session: AsyncSession, user: User, new: SubscriptionCreate, today: date, *, by: ChangedBy = ChangedBy.user, why: str | None = None
  ) -> SubscriptionSchema:
    if by == ChangedBy.assistant:
      await self._refuse_known(session, user, new)
    subscription = Subscription(user_id=user.id, **new.model_dump(mode="python", exclude={"prices", "sources"}), changes=[self._change(by, {}, why)])
    subscription.prices = [step.model_dump(mode="json") for step in new.prices]
    subscription.sources = [source.model_dump(mode="json") for source in new.sources]
    session.add(subscription)
    await session.flush()
    return await self._show(session, user, subscription, today)

  async def update(
    self,
    session: AsyncSession,
    user: User,
    subscription_id: UUID,
    change: SubscriptionUpdate,
    today: date,
    *,
    by: ChangedBy = ChangedBy.user,
    why: str | None = None,
  ) -> SubscriptionSchema:
    subscription = await self._find(session, user, subscription_id)
    as_json, as_python = change.model_dump(mode="json", exclude_unset=True), change.model_dump(exclude_unset=True)
    values = {name: as_json[name] if name in ("prices", "sources") else value for name, value in as_python.items()}
    values = {name: value for name, value in without_required_nulls(Subscription, values).items() if getattr(subscription, name) != value}
    if values:
      before = {name: self._stored(getattr(subscription, name)) for name in values}
      subscription.changes = [*subscription.changes, self._change(by, before, why)][-KEPT_CHANGES:]
      for name, value in values.items():
        setattr(subscription, name, value)
      await session.flush()
    return await self._show(session, user, subscription, today)

  async def undo(self, session: AsyncSession, user: User, subscription_id: UUID, today: date) -> SubscriptionSchema:
    """Takes back the latest change, whoever made it."""
    subscription = await self._find(session, user, subscription_id)
    latest = subscription.changes[-1] if subscription.changes else None
    if latest is None or not latest["before"]:
      raise ConflictError("There is nothing to undo")
    for name, value in latest["before"].items():
      is_day = isinstance(Subscription.__table__.columns[name].type, Date)
      setattr(subscription, name, date.fromisoformat(value) if is_day and value else value)
    subscription.changes = subscription.changes[:-1]
    await session.flush()
    return await self._show(session, user, subscription, today)

  async def remove(self, session: AsyncSession, user: User, subscription_id: UUID) -> None:
    (await self._find(session, user, subscription_id)).set_deleted_at()
    await session.flush()

  async def restore(self, session: AsyncSession, user: User, subscription_id: UUID, today: date) -> SubscriptionSchema:
    subscription = await self._find(session, user, subscription_id, removed=True)
    subscription.deleted_at = None
    await session.flush()
    return await self._show(session, user, subscription, today)

  async def _refuse_known(self, session: AsyncSession, user: User, new: SubscriptionCreate) -> None:
    repo = SubscriptionRepository.from_session(session)
    wanted = new.name.casefold()
    if any(old.name.casefold() == wanted for old in await repo.removed(user.id)):
      raise ConflictError(f"The user removed {new.name!r}: don't add it again")
    known = next((old for old in await repo.of_user(user.id) if old.name.casefold() == wanted), None)
    if known:
      raise ConflictError(f"{known.name!r} is already there: change it with id {known.id}, or give this one a name that tells them apart")

  async def _show(self, session: AsyncSession, user: User, subscription: Subscription, today: date) -> SubscriptionSchema:
    everyone = await SubscriptionRepository.from_session(session).of_user(user.id)
    return _shown(subscription, await self._rows(session, user, today), everyone, today)

  async def _rows(self, session: AsyncSession, user: User, today: date) -> list[RecurringRow]:
    return await TransactionRepository.from_session(session).recurring_rows(user.id, since=today - HISTORY)

  async def _find(self, session: AsyncSession, user: User, subscription_id: UUID, *, removed: bool = False) -> Subscription:
    subscription = await SubscriptionRepository.from_session(session).locked(subscription_id, user.id)
    if subscription is None or (subscription.deleted_at is not None) != removed:
      raise ResourceNotFound("This subscription is gone")
    return subscription

  @staticmethod
  def _stored(value: Any) -> Any:
    return value.isoformat() if isinstance(value, date) else value

  @staticmethod
  def _change(by: ChangedBy, before: dict[str, Any], why: str | None) -> dict[str, Any]:
    return {"at": utc_now().isoformat(), "by": by.value, "before": before, "why": why}


subscription_service = SubscriptionService()
