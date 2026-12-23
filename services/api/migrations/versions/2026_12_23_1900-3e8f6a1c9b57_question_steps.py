"""answers to a question can move, tick off or drop a task

Revision ID: 3e8f6a1c9b57
Revises: 7d1b5e9a3c42
Create Date: 2026-12-23 19:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "3e8f6a1c9b57"
down_revision: str | None = "7d1b5e9a3c42"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.add_column("questions", sa.Column("steps", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False))
  op.add_column("questions", sa.Column("taken", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
  op.drop_column("questions", "taken")
  op.drop_column("questions", "steps")
