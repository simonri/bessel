from datetime import date, datetime
from enum import StrEnum
from typing import Annotated, Self
from uuid import UUID

from pydantic import AfterValidator, Field, StringConstraints, model_validator

from api.common.schemas import RoundTripSchema, Schema
from api.models.subscription import ChangedBy, NoticeUnit
from api.recurring.detection import RecurringCadence

WEB_ADDRESS = r"^https?://[^\s/@]+(/\S*)?$"

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Currency = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z]{3}$")]
MatchWord = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=100)]


class PriceStep(RoundTripSchema):
  from_date: date = Field(description="The first day it costs this.")
  amount: int = Field(ge=0, description="Minor units per payment, fees included. 0 for a free trial.")
  approximate: bool = Field(default=False, description="Not promised anywhere, such as today's list price for a later year.")


def in_order(prices: list[PriceStep]) -> list[PriceStep]:
  if len({step.from_date for step in prices}) != len(prices):
    raise ValueError("Two prices start on the same day")
  return sorted(prices, key=lambda step: step.from_date)


Prices = Annotated[list[PriceStep], Field(min_length=1, max_length=20), AfterValidator(in_order)]


class SubscriptionSource(RoundTripSchema):
  label: str = Field(min_length=1, max_length=200, description="Where it says so: 'Order confirmation, 28 July'.")
  url: str | None = Field(default=None, max_length=2000, pattern=WEB_ADDRESS)


class _Terms(Schema):
  varies: bool = Field(default=False, description="Follows an exchange rate or use.")
  started_on: date | None = None
  charged_on: date | None = Field(default=None, description="Any day it is charged; the others are counted from it.")
  binding_until: date | None = Field(default=None, description="Can't be left before this day.")
  notice_count: int | None = Field(default=None, ge=1, le=365)
  notice_unit: NoticeUnit | None = None
  ends_on: date | None = Field(default=None, description="The last day it runs, once cancelled.")
  payment_method: str | None = Field(default=None, max_length=120)
  how_to_cancel: str | None = Field(default=None, max_length=2000)
  cancel_url: str | None = Field(default=None, max_length=2000, pattern=WEB_ADDRESS)
  terms: str | None = Field(default=None, max_length=4000, description="Anything else worth knowing.")
  sources: list[SubscriptionSource] = Field(default=[], max_length=10)
  unsure: str | None = Field(default=None, max_length=500, description="What the user should confirm.")
  match: list[MatchWord] = Field(default=[], max_length=10, description="Words in a transaction that make it a payment of this.")


class SubscriptionCreate(_Terms):
  name: Name
  is_business: bool = False
  currency: Currency
  cadence: RecurringCadence
  prices: Prices

  @model_validator(mode="after")
  def _notice_is_whole(self) -> Self:
    if (self.notice_count is None) != (self.notice_unit is None):
      raise ValueError("Notice needs both a number and a unit")
    return self


class SubscriptionUpdate(_Terms):
  """Only what is sent changes; null empties what can be empty."""

  name: Name | None = None
  is_business: bool | None = None
  currency: Currency | None = None
  cadence: RecurringCadence | None = None
  prices: Prices | None = None
  payments_checked_on: date | None = Field(default=None, description="Payments up to this day that looked wrong are explained.")

  @model_validator(mode="after")
  def _notice_is_whole(self) -> Self:
    sent = {"notice_count", "notice_unit"} & self.model_fields_set
    if sent and (len(sent) == 1 or (self.notice_count is None) != (self.notice_unit is None)):
      raise ValueError("Notice needs both a number and a unit")
    return self


class SubscriptionState(StrEnum):
  active = "active"
  trial = "trial"
  # Cancelled, and still running until its last day.
  cancelled = "cancelled"
  ended = "ended"


class EventKind(StrEnum):
  trial_ends = "trial_ends"
  price_change = "price_change"
  binding_ends = "binding_ends"
  renews = "renews"
  ends = "ends"


class SubscriptionEvent(Schema):
  kind: EventKind
  date: date
  old_amount: int | None = Field(description="Minor units, what it costs until then.")
  amount: int | None = Field(description="Minor units, what it costs from then.")
  approximate: bool
  act_by: date | None = Field(description="The last day to cancel to avoid it; none when there is nothing to avoid or it can't be left by then.")


class IssueKind(StrEnum):
  price_differs = "price_differs"
  charged_after_end = "charged_after_end"


class SubscriptionIssue(Schema):
  kind: IssueKind
  date: date
  paid: int
  expected: int | None


class SubscriptionPayment(Schema):
  transaction_id: UUID
  date: date
  amount: int
  currency: str


class SubscriptionChange(Schema):
  at: datetime
  by: ChangedBy
  fields: list[str]
  why: str | None


class SubscriptionSchema(_Terms):
  id: UUID
  name: str
  is_business: bool
  currency: str
  cadence: RecurringCadence
  prices: list[PriceStep]
  state: SubscriptionState
  amount: int = Field(description="Minor units, what a payment is today.")
  approximate: bool
  per_month: int = Field(description="Minor units in an average month, at today's price.")
  per_year: int
  next_charge: date | None
  next_amount: int | None
  events: list[SubscriptionEvent] = Field(description="What will change, soonest first.")
  issues: list[SubscriptionIssue] = Field(description="Payments that aren't what was agreed.")
  payments: list[SubscriptionPayment] = Field(description="The latest payments seen, newest first.")
  paid_total: int = Field(description="All payments seen in its own currency, in minor units.")
  paid_count: int
  paid_since: date | None = Field(description="The first payment seen.")
  changes: list[SubscriptionChange] = Field(description="Newest first.")


class SubscriptionTotal(Schema):
  is_business: bool
  currency: str
  count: int
  per_month: int
  per_year: int


class SubscriptionsResponse(Schema):
  subscriptions: list[SubscriptionSchema] = Field(description="Running ones by name, then ended ones.")
  totals: list[SubscriptionTotal] = Field(description="Of running ones, per owner and currency, at today's prices.")
