"""how often each page is opened

Revision ID: 4f9b2d6e8c13
Revises: 1d8e5b3c7a94
Create Date: 2026-12-26 21:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "4f9b2d6e8c13"
down_revision: str | None = "1d8e5b3c7a94"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "page_visits",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("day", sa.Date(), nullable=False),
    sa.Column("page", sa.String(length=40), nullable=False),
    sa.Column("visits", sa.Integer(), nullable=False),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("page_visits_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("page_visits_pkey")),
    sa.UniqueConstraint("user_id", "day", "page", name="page_visits_user_id_day_page_key"),
  )
  op.create_index(op.f("ix_page_visits_created_at"), "page_visits", ["created_at"])
  op.create_index(op.f("ix_page_visits_deleted_at"), "page_visits", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("page_visits")
