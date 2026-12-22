"""work assistants have prepared, to approve on Today

Revision ID: 7d1b5e9a3c42
Revises: c2d95e7f4b18
Create Date: 2026-12-22 23:59:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "7d1b5e9a3c42"
down_revision: str | None = "c2d95e7f4b18"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "prepared_work",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("status", sa.Enum("ready", "changes", "approved", "discarded", name="work_status"), nullable=False),
    sa.Column("title", sa.String(length=200), nullable=False),
    sa.Column("why", sa.String(length=500), nullable=False),
    sa.Column("next_step", sa.String(length=200), nullable=False),
    sa.Column("result", sa.Text(), nullable=False),
    sa.Column("unsure", sa.String(length=1000), nullable=True),
    sa.Column("private", sa.Boolean(), server_default=sa.false(), nullable=False),
    sa.Column("task_id", sa.Uuid(), nullable=True),
    sa.Column("note", sa.Text(), nullable=True),
    sa.Column("decided_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("prepared_work_user_id_fkey"), ondelete="CASCADE"),
    sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], name=op.f("prepared_work_task_id_fkey"), ondelete="SET NULL"),
    sa.PrimaryKeyConstraint("id", name=op.f("prepared_work_pkey")),
  )
  op.create_index(op.f("ix_prepared_work_user_id"), "prepared_work", ["user_id"])
  op.create_index(op.f("ix_prepared_work_created_at"), "prepared_work", ["created_at"])
  op.create_index(op.f("ix_prepared_work_deleted_at"), "prepared_work", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("prepared_work")
  sa.Enum(name="work_status").drop(op.get_bind())
