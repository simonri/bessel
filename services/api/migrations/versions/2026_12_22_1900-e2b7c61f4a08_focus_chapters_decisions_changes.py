"""memory: the day's focus, chapters, decisions to look back on, and what assistants changed

Revision ID: e2b7c61f4a08
Revises: c47a90be1d36
Create Date: 2026-12-22 19:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e2b7c61f4a08"
down_revision: str | None = "c47a90be1d36"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.execute("ALTER TYPE memory_event_kind ADD VALUE IF NOT EXISTS 'chapter'")
  op.execute("ALTER TYPE memory_event_category ADD VALUE IF NOT EXISTS 'decision' BEFORE 'other'")
  op.add_column("memory_events", sa.Column("review_on", sa.Date(), nullable=True))
  op.add_column("memory_events", sa.Column("outcome", sa.Text(), nullable=True))
  op.create_table(
    "memory_changes",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("batch_id", sa.Uuid(), nullable=False),
    sa.Column("subject", sa.String(length=20), nullable=False),
    sa.Column("subject_id", sa.Uuid(), nullable=False),
    sa.Column("before", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.Column("after", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("undone_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("memory_changes_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("memory_changes_pkey")),
  )
  op.create_index("ix_memory_changes_user_id_created_at", "memory_changes", ["user_id", "created_at"])
  op.create_index(op.f("ix_memory_changes_batch_id"), "memory_changes", ["batch_id"])
  op.create_table(
    "daily_focus",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("day", sa.Date(), nullable=False),
    sa.Column("title", sa.String(length=200), nullable=False),
    sa.Column("why", sa.String(length=500), nullable=True),
    sa.Column("task_id", sa.Uuid(), nullable=True),
    sa.Column("done_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], name=op.f("daily_focus_task_id_fkey"), ondelete="SET NULL"),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("daily_focus_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("daily_focus_pkey")),
    sa.UniqueConstraint("user_id", "day", name="daily_focus_user_id_day_key"),
  )
  for table in ("memory_changes", "daily_focus"):
    for column in ("created_at", "deleted_at"):
      op.create_index(op.f(f"ix_{table}_{column}"), table, [column])


def downgrade() -> None:
  # The two enum values stay: Postgres can't drop one, and nothing older reads them.
  op.execute("DELETE FROM memory_events WHERE kind = 'chapter'")
  op.execute("UPDATE memory_events SET category = 'other' WHERE category = 'decision'")
  op.drop_table("daily_focus")
  op.drop_table("memory_changes")
  op.drop_column("memory_events", "outcome")
  op.drop_column("memory_events", "review_on")
