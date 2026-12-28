"""whatsapp_reactions

Revision ID: 5b8c2e7d9a14
Revises: 3e7a9c5d1f42
Create Date: 2026-12-28 22:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "5b8c2e7d9a14"
down_revision: str | None = "3e7a9c5d1f42"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "whatsapp_reactions",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("chat_id", sa.String(length=100), nullable=False),
    sa.Column("message_id", sa.String(length=100), nullable=False),
    sa.Column("sender_id", sa.String(length=100), nullable=False),
    sa.Column("sender", sa.String(length=200), nullable=True),
    sa.Column("reacted_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("encrypted_emoji", sa.Text(), nullable=False),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("whatsapp_reactions_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("whatsapp_reactions_pkey")),
    sa.UniqueConstraint("user_id", "chat_id", "message_id", "sender_id", name="whatsapp_reactions_one_each_key"),
  )
  op.create_index(op.f("ix_whatsapp_reactions_created_at"), "whatsapp_reactions", ["created_at"])
  op.create_index(op.f("ix_whatsapp_reactions_deleted_at"), "whatsapp_reactions", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("whatsapp_reactions")
