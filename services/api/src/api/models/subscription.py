from datetime import date
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import Boolean, Date, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class NoticeUnit(StrEnum):
  days = "days"
  months = "months"


class ChangedBy(StrEnum):
  user = "user"
  assistant = "assistant"


class Subscription(RecordModel):
  """Something the user pays for again and again on terms: what it costs now and later, and when it can be left."""

  __tablename__ = "subscriptions"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  name: Mapped[str] = mapped_column(String(120), nullable=False)
  is_business: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
  currency: Mapped[str] = mapped_column(String(3), nullable=False)
  cadence: Mapped[str] = mapped_column(String(20), nullable=False)
  # Every price it has had or will get, oldest first, each from its day on. A free trial is a price of 0.
  prices: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
  # Follows an exchange rate or use, so a payment close to the price is as expected.
  varies: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
  started_on: Mapped[date | None] = mapped_column(Date, nullable=True)
  # Any day it is charged; the others are counted from it.
  charged_on: Mapped[date | None] = mapped_column(Date, nullable=True)
  binding_until: Mapped[date | None] = mapped_column(Date, nullable=True)
  notice_count: Mapped[int | None] = mapped_column(Integer, nullable=True)
  notice_unit: Mapped[str | None] = mapped_column(String(10), nullable=True)
  # The last day it runs, once it has been cancelled.
  ends_on: Mapped[date | None] = mapped_column(Date, nullable=True)
  payment_method: Mapped[str | None] = mapped_column(String(120), nullable=True)
  how_to_cancel: Mapped[str | None] = mapped_column(Text, nullable=True)
  cancel_url: Mapped[str | None] = mapped_column(String(2000), nullable=True)
  terms: Mapped[str | None] = mapped_column(Text, nullable=True)
  sources: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
  # What the user should confirm; none once it is right.
  unsure: Mapped[str | None] = mapped_column(String(500), nullable=True)
  # Words in a transaction's name or bank text that make it a payment of this.
  match: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
  # Payments up to this day that looked wrong are explained.
  payments_checked_on: Mapped[date | None] = mapped_column(Date, nullable=True)
  # What was changed, by whom and why, latest last, with the values before so it can be undone.
  changes: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list)
