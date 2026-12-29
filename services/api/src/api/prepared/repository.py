from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import func, or_

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.prepared_work import PreparedWork, WorkStatus
from api.models.task import Task

OPEN = (WorkStatus.ready, WorkStatus.changes)


class PreparedWorkRepository(
  RepositoryBase[PreparedWork],
  RepositoryIDMixin[PreparedWork, UUID],
  RepositoryUserMixin[PreparedWork],
):
  model = PreparedWork

  async def open(self, user_id: UUID) -> Sequence[PreparedWork]:
    """Waiting for the user or for a new version, the oldest first."""
    statement = self.get_base_statement().where(PreparedWork.user_id == user_id, PreparedWork.status.in_(OPEN))
    return await self.get_all(statement.order_by(PreparedWork.created_at, PreparedWork.id))

  async def open_for_task(self, task: Task) -> Sequence[PreparedWork]:
    statement = self.get_base_statement().where(PreparedWork.task_id == task.id, PreparedWork.status.in_(OPEN))
    return await self.get_all(statement.order_by(PreparedWork.created_at, PreparedWork.id).with_for_update())

  async def was_approved_for(self, task: Task) -> bool:
    statement = self.get_base_statement().where(PreparedWork.task_id == task.id, PreparedWork.status == WorkStatus.approved)
    return await self.get_one_or_none(statement.limit(1)) is not None

  async def since(self, user_id: UUID, since: datetime) -> Sequence[PreparedWork]:
    """Made or decided on after `since`, and everything still open; the latest first."""
    latest = func.greatest(PreparedWork.created_at, PreparedWork.decided_at)
    statement = self.get_base_statement().where(PreparedWork.user_id == user_id, or_(latest >= since, PreparedWork.status.in_(OPEN)))
    return await self.get_all(statement.order_by(latest.desc(), PreparedWork.id))

  async def locked(self, work_id: UUID, user_id: UUID) -> PreparedWork | None:
    """Held until the transaction ends, so two clicks can't both decide on it."""
    statement = self.get_base_statement().where(PreparedWork.id == work_id, PreparedWork.user_id == user_id)
    return await self.get_one_or_none(statement.with_for_update())
