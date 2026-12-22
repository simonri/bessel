from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import TIMESTAMP, Boolean, Enum, ForeignKey, String, Text, Uuid, false
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class QuestionKind(StrEnum):
  question = "question"
  idea = "idea"


class Question(RecordModel):
  """Something an assistant asks the user, or suggests for fun, answered with a click on Today."""

  __tablename__ = "questions"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  kind: Mapped[QuestionKind] = mapped_column(Enum(QuestionKind, name="question_kind"), nullable=False)
  text: Mapped[str] = mapped_column(String(300), nullable=False)
  why: Mapped[str | None] = mapped_column(String(500), nullable=True)
  options: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
  multiple: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
  chosen: Mapped[list[str] | None] = mapped_column(JSONB(none_as_null=True), nullable=True)
  # In the user's own words, beside or instead of the options.
  note: Mapped[str | None] = mapped_column(Text, nullable=True)
  answered_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  skipped_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
