from datetime import timedelta

from api.mcp.dates import today_for
from api.models.user import User
from api.page_visits.repository import PageVisitRepository
from api.page_visits.schemas import PageUse, PageUseResponse
from api.postgres import AsyncSession

DAYS = 60


class PageVisitService:
  async def count(self, session: AsyncSession, user: User, page: str) -> None:
    await PageVisitRepository.from_session(session).count(user.id, today_for(user), page)

  async def use(self, session: AsyncSession, user: User) -> PageUseResponse:
    repository = PageVisitRepository.from_session(session)
    totals = await repository.totals(user.id, today_for(user) - timedelta(days=DAYS - 1))
    return PageUseResponse(
      counted_since=await repository.first_day(user.id),
      pages=[PageUse(page=t.page, last_day=t.last_day, days=t.days, visits=t.visits) for t in totals],
    )


page_visit_service = PageVisitService()
