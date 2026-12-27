"""subscriptions: what the user pays for on terms

Revision ID: 8d3f1b6a5e27
Revises: 6a2c9e4d7b15
Create Date: 2026-12-27 13:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "8d3f1b6a5e27"
down_revision: str | None = "6a2c9e4d7b15"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "subscriptions",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("name", sa.String(length=120), nullable=False),
    sa.Column("is_business", sa.Boolean(), nullable=False),
    sa.Column("currency", sa.String(length=3), nullable=False),
    sa.Column("cadence", sa.String(length=20), nullable=False),
    sa.Column("prices", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("varies", sa.Boolean(), nullable=False),
    sa.Column("started_on", sa.Date(), nullable=True),
    sa.Column("charged_on", sa.Date(), nullable=True),
    sa.Column("binding_until", sa.Date(), nullable=True),
    sa.Column("notice_count", sa.Integer(), nullable=True),
    sa.Column("notice_unit", sa.String(length=10), nullable=True),
    sa.Column("ends_on", sa.Date(), nullable=True),
    sa.Column("payment_method", sa.String(length=120), nullable=True),
    sa.Column("how_to_cancel", sa.Text(), nullable=True),
    sa.Column("cancel_url", sa.String(length=2000), nullable=True),
    sa.Column("terms", sa.Text(), nullable=True),
    sa.Column("sources", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("unsure", sa.String(length=500), nullable=True),
    sa.Column("match", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("payments_checked_on", sa.Date(), nullable=True),
    sa.Column("changes", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("subscriptions_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("subscriptions_pkey")),
  )
  op.create_index(op.f("ix_subscriptions_created_at"), "subscriptions", ["created_at"])
  op.create_index(op.f("ix_subscriptions_deleted_at"), "subscriptions", ["deleted_at"])
  op.create_index(op.f("ix_subscriptions_user_id"), "subscriptions", ["user_id"])


def downgrade() -> None:
  op.drop_table("subscriptions")
