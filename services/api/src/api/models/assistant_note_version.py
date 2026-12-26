from datetime import datetime
from uuid import UUID

from sqlalchemy import TIMESTAMP, ForeignKey, Index, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class AssistantNoteVersion(RecordModel):
  """How a note read before it was replaced, so a run that writes over something can be undone."""

  __tablename__ = "assistant_note_versions"

  note_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("assistant_notes.id", ondelete="CASCADE"), nullable=False)
  content: Mapped[str] = mapped_column(Text, nullable=False)
  # When it was written, not when it was replaced.
  saved_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), nullable=False)

  __table_args__ = (Index("ix_assistant_note_versions_note_id_saved_at", "note_id", "saved_at"),)
