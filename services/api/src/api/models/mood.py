from enum import StrEnum
from uuid import UUID

from sqlalchemy import Enum, ForeignKey, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class Mood(StrEnum):
  tired = "tired"
  stressed = "stressed"
  low = "low"
  energetic = "energetic"


class MoodMark(RecordModel):
  """The user felt something other than usual, at the time it was created. No mark means a day like most."""

  __tablename__ = "moods"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  mood: Mapped[Mood] = mapped_column(Enum(Mood, name="mood"), nullable=False)
  why: Mapped[str | None] = mapped_column(String(300), nullable=True)
