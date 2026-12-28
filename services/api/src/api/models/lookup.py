from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import TIMESTAMP, ForeignKey, Integer, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class EntryKind(StrEnum):
  asked = "asked"
  found = "found"
  # Looked, but it wasn't there: where it looked and what is needed.
  missing = "missing"


class Lookup(RecordModel):
  """Something the user left for an assistant: to find out, to do, or to make better. Only the user closes it."""

  __tablename__ = "lookups"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  question: Mapped[str] = mapped_column(String(1000), nullable=False)
  # The whole conversation, oldest first: what was left, what came of it, and what the user said next.
  entries: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False)
  # Times it was looked for in vain since the user last asked.
  tries: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
  # When the user opened the latest answer.
  seen_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  closed_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
