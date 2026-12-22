from datetime import datetime
from uuid import UUID

from sqlalchemy import TIMESTAMP, Boolean, ForeignKey, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class WhatsAppMessage(RecordModel):
  """A message the reader on the user's computer passed on. Removed for good two weeks after it came in."""

  __tablename__ = "whatsapp_messages"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  chat_id: Mapped[str] = mapped_column(String(100), nullable=False)
  message_id: Mapped[str] = mapped_column(String(100), nullable=False)
  chat_name: Mapped[str] = mapped_column(String(200), nullable=False)
  is_group: Mapped[bool] = mapped_column(Boolean, nullable=False)
  sender: Mapped[str | None] = mapped_column(String(200), nullable=True)
  """None when the user wrote it."""
  sent_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), nullable=False)
  encrypted_text: Mapped[str] = mapped_column(Text, nullable=False)

  __table_args__ = (UniqueConstraint("user_id", "chat_id", "message_id", name="whatsapp_messages_user_id_chat_id_message_id_key"),)
