from fastapi import APIRouter

from api.page_visits.schemas import NewVisit, PageUseResponse
from api.page_visits.service import page_visit_service
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/page-visits", tags=["page-visits"])


@router.get("", summary="Get Page Use", response_model=PageUseResponse)
async def get_page_use(session: DBSession, current_user: CurrentDBUser) -> PageUseResponse:
  """Which pages of Bessel the user opens, to tell what can go."""
  return await page_visit_service.use(session, current_user)


@router.post("", summary="Count Page Visit", status_code=204)
async def count_page_visit(visit: NewVisit, session: DBSession, current_user: CurrentDBUser) -> None:
  await page_visit_service.count(session, current_user, visit.page)
