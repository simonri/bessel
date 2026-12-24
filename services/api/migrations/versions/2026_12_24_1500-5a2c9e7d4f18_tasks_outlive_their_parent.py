"""a routine's next task outlives the completed one it came from

Revision ID: 5a2c9e7d4f18
Revises: 3e8f6a1c9b57
Create Date: 2026-12-24 15:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

revision: str = "5a2c9e7d4f18"
down_revision: str | None = "3e8f6a1c9b57"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
  op.create_index(op.f("ix_tasks_parent_task_id"), "tasks", ["parent_task_id"])
  op.drop_constraint("tasks_parent_task_id_fkey", "tasks", type_="foreignkey")
  op.create_foreign_key("tasks_parent_task_id_fkey", "tasks", "tasks", ["parent_task_id"], ["id"], ondelete="SET NULL")


def downgrade() -> None:
  op.drop_constraint("tasks_parent_task_id_fkey", "tasks", type_="foreignkey")
  op.create_foreign_key("tasks_parent_task_id_fkey", "tasks", "tasks", ["parent_task_id"], ["id"])
  op.drop_index(op.f("ix_tasks_parent_task_id"), table_name="tasks")
