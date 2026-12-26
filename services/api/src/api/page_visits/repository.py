from datetime import date
from typing import NamedTuple
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from api.common.repository.base import RepositoryBase
from api.models.page_visit import PageVisit


class PageTotals(NamedTuple):
  page: str
  last_day: date
  days: int
  visits: int


class PageVisitRepository(RepositoryBase[PageVisit]):
  model = PageVisit

  async def count(self, user_id: UUID, day: date, page: str) -> None:
    statement = pg_insert(PageVisit).values(user_id=user_id, day=day, page=page, visits=1)
    await self.session.execute(
      statement.on_conflict_do_update(index_elements=["user_id", "day", "page"], set_={"visits": PageVisit.visits + 1}),
    )

  async def first_day(self, user_id: UUID) -> date | None:
    return (await self.session.execute(select(func.min(PageVisit.day)).where(PageVisit.user_id == user_id))).scalar_one()

  async def totals(self, user_id: UUID, since: date) -> list[PageTotals]:
    """Every page ever opened, with how much it was from `since` on; the most used first."""
    recent = PageVisit.day >= since
    days, visits = func.count().filter(recent), func.coalesce(func.sum(PageVisit.visits).filter(recent), 0)
    statement = (
      select(PageVisit.page, func.max(PageVisit.day), days, visits)
      .where(PageVisit.user_id == user_id)
      .group_by(PageVisit.page)
      .order_by(days.desc(), visits.desc(), PageVisit.page)
    )
    return [PageTotals(*row) for row in (await self.session.execute(statement)).all()]
