from datetime import date
from uuid import UUID

from fastapi import APIRouter

from api.briefing.schemas import BriefingResponse, ItemUpdate
from api.briefing.service import briefing_service
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/briefing", tags=["briefing"])


@router.get("", summary="Get Briefing", response_model=BriefingResponse)
async def get_briefing(day: date, session: DBSession, current_user: CurrentDBUser) -> BriefingResponse:
  """What an assistant found that costs to miss, as far as it is still open."""
  return BriefingResponse(briefing=await briefing_service.get(session, current_user, day))


@router.patch("/{briefing_id}/items/{item_id}", summary="Settle Briefing Item", status_code=204)
async def settle_briefing_item(briefing_id: UUID, item_id: UUID, update: ItemUpdate, session: DBSession, current_user: CurrentDBUser) -> None:
  """Done ticks off its task, and later moves one that is due to tomorrow. Open takes either back."""
  await briefing_service.settle(session, current_user, briefing_id, item_id, update.state)
