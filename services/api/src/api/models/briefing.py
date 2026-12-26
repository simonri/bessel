from datetime import date
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import Date, ForeignKey, String, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class ItemState(StrEnum):
  open = "open"
  done = "done"
  # Seen, and not today's.
  later = "later"


class Briefing(RecordModel):
  """What costs to miss on a day, found by an assistant's morning run and dealt with by a click on Today."""

  __tablename__ = "briefings"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  day: Mapped[date] = mapped_column(Date, nullable=False)
  # {id, title, why, task_id, task_day, url, state, taken}; `taken` is what the click did to the task, so it can be undone.
  items: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
  closing: Mapped[str | None] = mapped_column(String(300), nullable=True)

  __table_args__ = (UniqueConstraint("user_id", "day", name="briefings_user_id_day_key"),)
