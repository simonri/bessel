from datetime import date, datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import TIMESTAMP, Date, ForeignKey, String, Text, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from api.models.base import RecordModel
from api.models.task import Task


class FocusState(StrEnum):
  open = "open"
  done = "done"
  moved = "moved"
  dropped = "dropped"


class DailyFocus(RecordModel):
  """The one thing that matters most on a day, chosen by an assistant and shown first on Today."""

  __tablename__ = "daily_focus"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  day: Mapped[date] = mapped_column(Date, nullable=False)
  title: Mapped[str] = mapped_column(String(200), nullable=False)
  why: Mapped[str | None] = mapped_column(String(500), nullable=True)
  task_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
  # Where it is done: a web page or a phone number.
  url: Mapped[str | None] = mapped_column(String(2000), nullable=True)
  # What to write, when writing a few words is the whole of it, and what the user wrote.
  asks: Mapped[str | None] = mapped_column(String(200), nullable=True)
  answer: Mapped[str | None] = mapped_column(Text, nullable=True)
  # moved or dropped, when it didn't happen.
  settled: Mapped[str | None] = mapped_column(String(20), nullable=True)
  # What moving it did to its task, so it can be undone.
  taken: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
  done_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)

  task: Mapped[Task | None] = relationship(lazy="selectin")

  __table_args__ = (UniqueConstraint("user_id", "day", name="daily_focus_user_id_day_key"),)
