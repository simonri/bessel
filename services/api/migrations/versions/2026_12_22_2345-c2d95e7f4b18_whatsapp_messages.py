"""WhatsApp messages, kept for two weeks

Revision ID: c2d95e7f4b18
Revises: 4be81c07d95a
Create Date: 2026-12-22 23:45:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c2d95e7f4b18"
down_revision: str | None = "4be81c07d95a"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "whatsapp_messages",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("chat_id", sa.String(length=100), nullable=False),
    sa.Column("message_id", sa.String(length=100), nullable=False),
    sa.Column("chat_name", sa.String(length=200), nullable=False),
    sa.Column("is_group", sa.Boolean(), nullable=False),
    sa.Column("sender", sa.String(length=200), nullable=True),
    sa.Column("sent_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("encrypted_text", sa.Text(), nullable=False),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("whatsapp_messages_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("whatsapp_messages_pkey")),
    sa.UniqueConstraint("user_id", "chat_id", "message_id", name="whatsapp_messages_user_id_chat_id_message_id_key"),
  )
  op.create_index(op.f("ix_whatsapp_messages_created_at"), "whatsapp_messages", ["created_at"])
  op.create_index(op.f("ix_whatsapp_messages_deleted_at"), "whatsapp_messages", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("whatsapp_messages")
