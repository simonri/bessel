from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.mood import MoodMark


class MoodRepository(
  RepositoryBase[MoodMark],
  RepositoryIDMixin[MoodMark, UUID],
  RepositoryUserMixin[MoodMark],
):
  model = MoodMark

  async def since(self, user_id: UUID, since: datetime) -> Sequence[MoodMark]:
    statement = self.get_base_statement().where(MoodMark.user_id == user_id, MoodMark.created_at >= since, MoodMark.deleted_at.is_(None))
    return await self.get_all(statement.order_by(MoodMark.created_at.desc(), MoodMark.id))
