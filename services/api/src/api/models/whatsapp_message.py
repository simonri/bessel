from datetime import datetime
from uuid import UUID

from sqlalchemy import TIMESTAMP, Boolean, ForeignKey, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class WhatsAppMessage(RecordModel):
  """A message the reader on the user's computer passed on. Kept until the user deletes it."""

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
  reply_to_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
  reply_to_sender: Mapped[str | None] = mapped_column(String(200), nullable=True)
  """None when the user wrote the message it answers."""
  encrypted_reply_text: Mapped[str | None] = mapped_column(Text, nullable=True)
  """What that message said when it was answered: it can be one that never came here."""

  __table_args__ = (UniqueConstraint("user_id", "chat_id", "message_id", name="whatsapp_messages_user_id_chat_id_message_id_key"),)


class WhatsAppReaction(RecordModel):
  """An emoji someone put on a message, or their vote in a poll. It can arrive without the message, so it only goes by its id."""

  __tablename__ = "whatsapp_reactions"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  chat_id: Mapped[str] = mapped_column(String(100), nullable=False)
  message_id: Mapped[str] = mapped_column(String(100), nullable=False)
  kind: Mapped[str] = mapped_column(String(10), nullable=False)
  """emoji or vote."""
  sender_id: Mapped[str] = mapped_column(String(100), nullable=False)
  sender: Mapped[str | None] = mapped_column(String(200), nullable=True)
  """None when the user reacted."""
  reacted_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), nullable=False)
  encrypted_emoji: Mapped[str] = mapped_column(Text, nullable=False)

  __table_args__ = (UniqueConstraint("user_id", "chat_id", "message_id", "sender_id", "kind", name="whatsapp_reactions_one_of_a_kind_key"),)
