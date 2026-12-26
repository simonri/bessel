"""what the user wonders, for an assistant to find out

Revision ID: 6a2c9e4d7b15
Revises: 4f9b2d6e8c13
Create Date: 2026-12-27 01:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "6a2c9e4d7b15"
down_revision: str | None = "4f9b2d6e8c13"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "lookups",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("question", sa.String(length=1000), nullable=False),
    sa.Column("entries", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("tries", sa.Integer(), server_default="0", nullable=False),
    sa.Column("seen_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("closed_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("lookups_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("lookups_pkey")),
  )
  op.create_index(op.f("ix_lookups_created_at"), "lookups", ["created_at"])
  op.create_index(op.f("ix_lookups_deleted_at"), "lookups", ["deleted_at"])
  op.create_index(op.f("ix_lookups_user_id"), "lookups", ["user_id"])


def downgrade() -> None:
  op.drop_table("lookups")
