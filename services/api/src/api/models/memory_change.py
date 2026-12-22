from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import TIMESTAMP, ForeignKey, Index, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class MemoryChange(RecordModel):
  """One thing an assistant changed in memory: how it was and how it became, so the user can see it and take it back."""

  __tablename__ = "memory_changes"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  # What changed together: a fact and the one that replaced it are undone as one.
  batch_id: Mapped[UUID] = mapped_column(Uuid, nullable=False, index=True)
  # "fact", "event" or "person", and which one.
  subject: Mapped[str] = mapped_column(String(20), nullable=False)
  subject_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
  # Empty when it was added.
  before: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True), nullable=True)
  after: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
  undone_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)

  __table_args__ = (Index("ix_memory_changes_user_id_created_at", "user_id", "created_at"),)
