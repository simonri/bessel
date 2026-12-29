"""mail pictures

Revision ID: e2f7a90b41cd
Revises: d7b41c8e0f26
Create Date: 2026-12-29 21:50:00

"""

import sqlalchemy as sa
from alembic import op

revision = "e2f7a90b41cd"
down_revision = "d7b41c8e0f26"
branch_labels = None
depends_on = None


def upgrade() -> None:
  op.add_column("users", sa.Column("mail_pictures", sa.Boolean(), server_default=sa.text("false"), nullable=False))


def downgrade() -> None:
  op.drop_column("users", "mail_pictures")
