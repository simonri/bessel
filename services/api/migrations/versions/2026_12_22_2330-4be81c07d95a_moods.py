"""how the user feels when it isn't as usual

Revision ID: 4be81c07d95a
Revises: 9f3d2a6c71be
Create Date: 2026-12-22 23:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "4be81c07d95a"
down_revision: str | None = "9f3d2a6c71be"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_table(
    "moods",
    sa.Column("user_id", sa.Uuid(), nullable=False),
    sa.Column("mood", sa.Enum("tired", "stressed", "low", "energetic", name="mood"), nullable=False),
    sa.Column("why", sa.String(length=300), nullable=True),
    sa.Column("id", sa.Uuid(), nullable=False),
    sa.Column("created_at", sa.TIMESTAMP(timezone=True), nullable=False),
    sa.Column("modified_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True),
    sa.ForeignKeyConstraint(["user_id"], ["users.id"], name=op.f("moods_user_id_fkey"), ondelete="CASCADE"),
    sa.PrimaryKeyConstraint("id", name=op.f("moods_pkey")),
  )
  op.create_index(op.f("ix_moods_user_id"), "moods", ["user_id"])
  op.create_index(op.f("ix_moods_created_at"), "moods", ["created_at"])
  op.create_index(op.f("ix_moods_deleted_at"), "moods", ["deleted_at"])


def downgrade() -> None:
  op.drop_table("moods")
  sa.Enum(name="mood").drop(op.get_bind())
