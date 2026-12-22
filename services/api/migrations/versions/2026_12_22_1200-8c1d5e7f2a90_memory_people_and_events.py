"""memory people and events

Revision ID: 8c1d5e7f2a90
Revises: 5b7e2c9d4a1f
Create Date: 2026-12-22 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "8c1d5e7f2a90"
down_revision: str | None = "5b7e2c9d4a1f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _record_columns() -> list[sa.Column]:
  return [
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
  ]


def upgrade() -> None:
  op.create_table(
    "memory_people",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("name", sa.String(length=200), nullable=False),
    sa.Column("aliases", postgresql.ARRAY(sa.String(length=200)), server_default=sa.text("'{}'"), nullable=False),
    sa.Column("relation", sa.String(length=300), nullable=True),
    sa.Column("contact_id", sa.Uuid(), nullable=True),
    *_record_columns(),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("memory_people_user_id_fkey"), ondelete="CASCADE"),
    sa.ForeignKeyConstraint(["contact_id"], ["contacts.id"], name=op.f("memory_people_contact_id_fkey"), ondelete="SET NULL"),
    sa.PrimaryKeyConstraint("id", name=op.f("memory_people_pkey")),
  )
  for column in ("user_id", "contact_id", "created_at", "deleted_at"):
    op.create_index(op.f(f"ix_memory_people_{column}"), "memory_people", [column])
  op.create_index(
    "ix_memory_people_user_name", "memory_people", ["user_id", sa.text("lower(name)")], unique=True, postgresql_where=sa.text("deleted_at IS NULL")
  )

  op.create_table(
    "memory_events",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("kind", sa.Enum("event", "day", name="memory_event_kind"), nullable=False),
    sa.Column("happened_on", sa.Date(), nullable=False),
    sa.Column("ended_on", sa.Date(), nullable=True),
    sa.Column("title", sa.String(length=300), nullable=False),
    sa.Column("detail", sa.Text(), nullable=True),
    sa.Column("importance", sa.SmallInteger(), server_default=sa.text("3"), nullable=False),
    sa.Column("sensitivity", postgresql.ENUM(name="memory_sensitivity", create_type=False), server_default="normal", nullable=False),
    sa.Column("evidence", postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'::jsonb"), nullable=False),
    sa.Column("embedding", postgresql.ARRAY(sa.REAL()), nullable=True),
    sa.Column("embedding_key", sa.String(length=64), nullable=True),
    *_record_columns(),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("memory_events_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("memory_events_pkey")),
  )
  for column in ("created_at", "deleted_at"):
    op.create_index(op.f(f"ix_memory_events_{column}"), "memory_events", [column])
  op.create_index("ix_memory_events_user_id_happened_on", "memory_events", ["user_id", "happened_on"])
  op.create_index(
    "ix_memory_events_one_diary_entry_a_day",
    "memory_events",
    ["user_id", "happened_on"],
    unique=True,
    postgresql_where=sa.text("kind = 'day' AND deleted_at IS NULL"),
  )

  for table, column, target in (("memory_fact_people", "fact_id", "memory_facts"), ("memory_event_people", "event_id", "memory_events")):
    op.create_table(
      table,
      sa.Column(column, sa.Uuid(), nullable=False),
      sa.Column("person_id", sa.Uuid(), nullable=False),
      sa.ForeignKeyConstraint([column], [f"{target}.id"], name=op.f(f"{table}_{column}_fkey"), ondelete="CASCADE"),
      sa.ForeignKeyConstraint(["person_id"], ["memory_people.id"], name=op.f(f"{table}_person_id_fkey"), ondelete="CASCADE"),
      sa.PrimaryKeyConstraint(column, "person_id", name=op.f(f"{table}_pkey")),
    )
    op.create_index(op.f(f"ix_{table}_person_id"), table, ["person_id"])


def downgrade() -> None:
  op.drop_table("memory_event_people")
  op.drop_table("memory_fact_people")
  op.drop_table("memory_events")
  op.drop_table("memory_people")
  op.execute("DROP TYPE memory_event_kind")
