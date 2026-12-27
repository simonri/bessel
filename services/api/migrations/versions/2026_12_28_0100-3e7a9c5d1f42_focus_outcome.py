"""daily_focus: where it is done, what was written, and how it went

Revision ID: 3e7a9c5d1f42
Revises: 8d3f1b6a5e27
Create Date: 2026-12-28 01:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "3e7a9c5d1f42"
down_revision: str | None = "8d3f1b6a5e27"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.add_column("daily_focus", sa.Column("url", sa.String(length=2000), nullable=True))
  op.add_column("daily_focus", sa.Column("asks", sa.String(length=200), nullable=True))
  op.add_column("daily_focus", sa.Column("answer", sa.Text(), nullable=True))
  op.add_column("daily_focus", sa.Column("settled", sa.String(length=20), nullable=True))
  op.add_column("daily_focus", sa.Column("taken", postgresql.JSONB(astext_type=sa.Text()), nullable=True))


def downgrade() -> None:
  for column in ("taken", "settled", "answer", "asks", "url"):
    op.drop_column("daily_focus", column)
