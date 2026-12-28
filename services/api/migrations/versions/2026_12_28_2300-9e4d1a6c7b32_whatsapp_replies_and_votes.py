"""whatsapp: what a message answers, and votes in polls

Revision ID: 9e4d1a6c7b32
Revises: 5b8c2e7d9a14
Create Date: 2026-12-28 23:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "9e4d1a6c7b32"
down_revision: str | None = "5b8c2e7d9a14"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.add_column("whatsapp_messages", sa.Column("reply_to_id", sa.String(length=100), nullable=True))
  op.add_column("whatsapp_messages", sa.Column("reply_to_sender", sa.String(length=200), nullable=True))
  op.add_column("whatsapp_messages", sa.Column("encrypted_reply_text", sa.Text(), nullable=True))
  op.add_column("whatsapp_reactions", sa.Column("kind", sa.String(length=10), nullable=False, server_default="emoji"))
  op.alter_column("whatsapp_reactions", "kind", server_default=None)
  op.drop_constraint("whatsapp_reactions_one_each_key", "whatsapp_reactions", type_="unique")
  op.create_unique_constraint("whatsapp_reactions_one_of_a_kind_key", "whatsapp_reactions", ["user_id", "chat_id", "message_id", "sender_id", "kind"])


def downgrade() -> None:
  op.execute("DELETE FROM whatsapp_reactions WHERE kind <> 'emoji'")
  op.drop_constraint("whatsapp_reactions_one_of_a_kind_key", "whatsapp_reactions", type_="unique")
  op.drop_column("whatsapp_reactions", "kind")
  op.create_unique_constraint("whatsapp_reactions_one_each_key", "whatsapp_reactions", ["user_id", "chat_id", "message_id", "sender_id"])
  for column in ("encrypted_reply_text", "reply_to_sender", "reply_to_id"):
    op.drop_column("whatsapp_messages", column)
