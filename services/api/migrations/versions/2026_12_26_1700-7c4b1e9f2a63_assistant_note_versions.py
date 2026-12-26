"""keep how an assistant's note read before each change

Revision ID: 7c4b1e9f2a63
Revises: 5a2c9e7d4f18
Create Date: 2026-12-26 17:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7c4b1e9f2a63"
down_revision: str | None = "5a2c9e7d4f18"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "assistant_note_versions",
    sa.Column("note_id", sa.Uuid(), nullable=False),
    sa.Column("content", sa.Text(), nullable=False),
    sa.Column("saved_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["note_id"], ["assistant_notes.id"], name=op.f("assistant_note_versions_note_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("assistant_note_versions_pkey")),
  )
  op.create_index(op.f("ix_assistant_note_versions_created_at"), "assistant_note_versions", ["created_at"])
  op.create_index(op.f("ix_assistant_note_versions_deleted_at"), "assistant_note_versions", ["deleted_at"])
  op.create_index("ix_assistant_note_versions_note_id_saved_at", "assistant_note_versions", ["note_id", "saved_at"])


def downgrade() -> None:
  op.drop_table("assistant_note_versions")
