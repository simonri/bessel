from datetime import date
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import REAL, Boolean, Date, Enum, ForeignKey, Index, SmallInteger, String, Text, Uuid, text
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from api.models.base import RecordModel
from api.models.memory_fact import MemorySensitivity
from api.models.memory_person import MemoryPerson, memory_event_people


class MemoryEventKind(StrEnum):
  event = "event"
  day = "day"
  chapter = "chapter"


class MemoryEventCategory(StrEnum):
  birth = "birth"
  move = "move"
  work = "work"
  education = "education"
  relationship = "relationship"
  family = "family"
  health = "health"
  travel = "travel"
  milestone = "milestone"
  decision = "decision"
  other = "other"


class DatePrecision(StrEnum):
  day = "day"
  month = "month"
  year = "year"


class MemoryEvent(RecordModel):
  """Something that happened in the user's life, or will, or in the life of someone they know. Facts say what is true;
  events say what happened."""

  __tablename__ = "memory_events"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  # `day` is the diary entry for a whole day, one per day; `chapter` sums up a week, a month or a year.
  kind: Mapped[MemoryEventKind] = mapped_column(Enum(MemoryEventKind, name="memory_event_kind"), nullable=False)
  # Whose life it is part of; empty for the user's own. `people` are those the user shared it with.
  about_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("memory_people.id", ondelete="CASCADE"), nullable=True, index=True)
  category: Mapped[MemoryEventCategory] = mapped_column(
    Enum(MemoryEventCategory, name="memory_event_category"), nullable=False, default=MemoryEventCategory.other, server_default="other"
  )
  # How much of the dates is known: a year is stored as its first day.
  precision: Mapped[DatePrecision] = mapped_column(
    Enum(DatePrecision, name="memory_date_precision"), nullable=False, default=DatePrecision.day, server_default="day"
  )
  approximate: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
  happened_on: Mapped[date] = mapped_column(Date, nullable=False)
  ended_on: Mapped[date | None] = mapped_column(Date, nullable=True)
  title: Mapped[str] = mapped_column(String(300), nullable=False)
  detail: Mapped[str | None] = mapped_column(Text, nullable=True)
  # For a decision: when to look back at it, and how it turned out.
  review_on: Mapped[date | None] = mapped_column(Date, nullable=True)
  outcome: Mapped[str | None] = mapped_column(Text, nullable=True)
  importance: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=3, server_default=text("3"))
  sensitivity: Mapped[MemorySensitivity] = mapped_column(
    Enum(MemorySensitivity, name="memory_sensitivity", create_type=False), nullable=False, default=MemorySensitivity.normal, server_default="normal"
  )
  evidence: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list, server_default=text("'[]'::jsonb"))
  embedding: Mapped[list[float] | None] = mapped_column(ARRAY(REAL), nullable=True)
  embedding_key: Mapped[str | None] = mapped_column(String(64), nullable=True)

  about: Mapped[MemoryPerson | None] = relationship(foreign_keys=[about_id], lazy="selectin")
  people: Mapped[list[MemoryPerson]] = relationship(secondary=memory_event_people, lazy="selectin", order_by=MemoryPerson.name)

  __table_args__ = (
    Index("ix_memory_events_user_id_happened_on", "user_id", "happened_on"),
    Index("ix_memory_events_one_diary_entry_a_day", "user_id", "happened_on", unique=True, postgresql_where=text("kind = 'day' AND deleted_at IS NULL")),
  )
