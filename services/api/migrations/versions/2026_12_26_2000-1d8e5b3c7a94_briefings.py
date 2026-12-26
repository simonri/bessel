"""what costs to miss on a day, dealt with by a click on Today

Revision ID: 1d8e5b3c7a94
Revises: 7c4b1e9f2a63
Create Date: 2026-12-26 20:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "1d8e5b3c7a94"
down_revision: str | None = "7c4b1e9f2a63"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "briefings",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("day", sa.Date(), nullable=False),
    sa.Column("items", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("closing", sa.String(length=300), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("briefings_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("briefings_pkey")),
    sa.UniqueConstraint("user_id", "day", name="briefings_user_id_day_key"),
  )
  op.create_index(op.f("ix_briefings_created_at"), "briefings", ["created_at"])
  op.create_index(op.f("ix_briefings_deleted_at"), "briefings", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("briefings")
