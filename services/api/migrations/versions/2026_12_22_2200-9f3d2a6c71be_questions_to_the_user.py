"""questions and ideas from assistants, answered with a click

Revision ID: 9f3d2a6c71be
Revises: e2b7c61f4a08
Create Date: 2026-12-22 22:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "9f3d2a6c71be"
down_revision: str | None = "e2b7c61f4a08"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "questions",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("kind", sa.Enum("question", "idea", name="question_kind"), nullable=False),
    sa.Column("text", sa.String(length=300), nullable=False),
    sa.Column("why", sa.String(length=500), nullable=True),
    sa.Column("options", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column("multiple", sa.Boolean(), server_default=sa.false(), nullable=False),
    sa.Column("chosen", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    sa.Column("note", sa.Text(), nullable=True),
    sa.Column("answered_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("skipped_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("questions_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("questions_pkey")),
  )
  op.create_index(op.f("ix_questions_user_id"), "questions", ["user_id"])
  op.create_index(op.f("ix_questions_created_at"), "questions", ["created_at"])
  op.create_index(op.f("ix_questions_deleted_at"), "questions", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("questions")
  sa.Enum(name="question_kind").drop(op.get_bind())
