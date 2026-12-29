"""tasks: who does it, and why Claude gave it back

Revision ID: c3a7e52f9b18
Revises: 9e4d1a6c7b32
Create Date: 2026-12-29 21:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c3a7e52f9b18"
down_revision: str | None = "9e4d1a6c7b32"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.add_column("tasks", sa.Column("assignee", sa.String(length=10), nullable=False, server_default="me"))
  op.add_column("tasks", sa.Column("assigned_at", sa.TIMESTAMP(timezone=True), nullable=True))
  op.add_column("tasks", sa.Column("taken_at", sa.TIMESTAMP(timezone=True), nullable=True))
  op.add_column("tasks", sa.Column("tries", sa.Integer(), nullable=False, server_default="0"))
  op.add_column("tasks", sa.Column("returned_reason", sa.String(length=1000), nullable=True))


def downgrade() -> None:
  for column in ("returned_reason", "tries", "taken_at", "assigned_at", "assignee"):
    op.drop_column("tasks", column)
