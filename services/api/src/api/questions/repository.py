from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import func, or_

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.question import Question


class QuestionRepository(
  RepositoryBase[Question],
  RepositoryIDMixin[Question, UUID],
  RepositoryUserMixin[Question],
):
  model = Question

  async def open(self, user_id: UUID) -> Sequence[Question]:
    """Waiting for an answer, the oldest first."""
    statement = self.get_base_statement().where(Question.user_id == user_id, Question.answered_at.is_(None), Question.skipped_at.is_(None))
    return await self.get_all(statement.order_by(Question.created_at, Question.id))

  async def since(self, user_id: UUID, since: datetime) -> Sequence[Question]:
    """Asked, answered or skipped after `since`, and everything still open; the latest first."""
    latest = func.greatest(Question.created_at, Question.answered_at, Question.skipped_at)
    still_open = Question.answered_at.is_(None) & Question.skipped_at.is_(None)
    statement = self.get_base_statement().where(Question.user_id == user_id, or_(latest >= since, still_open))
    return await self.get_all(statement.order_by(latest.desc(), Question.id))
