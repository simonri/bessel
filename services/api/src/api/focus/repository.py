from collections.abc import Sequence
from datetime import date
from uuid import UUID

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.daily_focus import DailyFocus


class DailyFocusRepository(
  RepositoryBase[DailyFocus],
  RepositoryIDMixin[DailyFocus, UUID],
  RepositoryUserMixin[DailyFocus],
):
  model = DailyFocus

  async def for_day(self, user_id: UUID, day: date) -> DailyFocus | None:
    return await self.get_one_or_none(self.get_base_statement().where(DailyFocus.user_id == user_id, DailyFocus.day == day))

  async def locked(self, focus_id: UUID, user_id: UUID) -> DailyFocus | None:
    """Held until the transaction ends, so two taps can't both move it."""
    statement = self.get_base_statement().where(DailyFocus.id == focus_id, DailyFocus.user_id == user_id)
    return await self.get_one_or_none(statement.with_for_update())

  async def between(self, user_id: UUID, start: date, end: date) -> Sequence[DailyFocus]:
    statement = self.get_base_statement().where(DailyFocus.user_id == user_id, DailyFocus.day >= start, DailyFocus.day <= end)
    return await self.get_all(statement.order_by(DailyFocus.day.desc()))
