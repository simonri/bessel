"""memory: other people's lives, rough dates and social accounts

Revision ID: c47a90be1d36
Revises: 8c1d5e7f2a90
Create Date: 2026-12-22 15:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c47a90be1d36"
down_revision: str | None = "8c1d5e7f2a90"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PRECISION = postgresql.ENUM("day", "month", "year", name="memory_date_precision", create_type=False)
CATEGORY = postgresql.ENUM(
  "birth",
  "move",
  "work",
  "education",
  "relationship",
  "family",
  "health",
  "travel",
  "milestone",
  "other",
  name="memory_event_category",
  create_type=False,
)


def upgrade() -> None:
  PRECISION.create(op.get_bind())
  CATEGORY.create(op.get_bind())
  op.add_column("memory_events", sa.Column("about_id", sa.Uuid(), nullable=True))
  op.add_column("memory_events", sa.Column("category", CATEGORY, server_default="other", nullable=False))
  op.add_column("memory_events", sa.Column("precision", PRECISION, server_default="day", nullable=False))
  op.add_column("memory_events", sa.Column("approximate", sa.Boolean(), server_default=sa.false(), nullable=False))
  op.create_foreign_key(op.f("memory_events_about_id_fkey"), "memory_events", "memory_people", ["about_id"], ["id"], ondelete="CASCADE")
  op.create_index(op.f("ix_memory_events_about_id"), "memory_events", ["about_id"])
  op.add_column("memory_people", sa.Column("birthday", sa.String(length=10), nullable=True))
  op.add_column("memory_people", sa.Column("lives_in", sa.String(length=200), nullable=True))
  op.add_column(
    "memory_people",
    sa.Column("socials", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False),
  )


def downgrade() -> None:
  op.drop_column("memory_people", "socials")
  op.drop_column("memory_people", "lives_in")
  op.drop_column("memory_people", "birthday")
  op.drop_index(op.f("ix_memory_events_about_id"), table_name="memory_events")
  op.drop_constraint(op.f("memory_events_about_id_fkey"), "memory_events", type_="foreignkey")
  for column in ("approximate", "precision", "category", "about_id"):
    op.drop_column("memory_events", column)
  CATEGORY.drop(op.get_bind())
  PRECISION.drop(op.get_bind())
