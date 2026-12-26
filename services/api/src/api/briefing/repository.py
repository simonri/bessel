from collections.abc import Sequence
from datetime import date
from uuid import UUID

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.briefing import Briefing


class BriefingRepository(
  RepositoryBase[Briefing],
  RepositoryIDMixin[Briefing, UUID],
  RepositoryUserMixin[Briefing],
):
  model = Briefing

  async def for_day(self, user_id: UUID, day: date) -> Briefing | None:
    return await self.get_one_or_none(self.get_base_statement().where(Briefing.user_id == user_id, Briefing.day == day))

  async def since(self, user_id: UUID, day: date) -> Sequence[Briefing]:
    statement = self.get_base_statement().where(Briefing.user_id == user_id, Briefing.day >= day)
    return await self.get_all(statement.order_by(Briefing.day.desc()))

  async def locked(self, briefing_id: UUID, user_id: UUID) -> Briefing | None:
    """Held until the transaction ends, so two clicks can't overwrite each other."""
    statement = self.get_base_statement().where(Briefing.id == briefing_id, Briefing.user_id == user_id)
    return await self.get_one_or_none(statement.with_for_update())
