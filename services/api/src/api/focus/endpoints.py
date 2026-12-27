from datetime import date
from uuid import UUID

from fastapi import APIRouter

from api.focus.schemas import Focus, FocusResponse, FocusUpdate
from api.focus.service import focus_service
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/focus", tags=["focus"])


@router.get("", summary="Get Daily Focus", response_model=FocusResponse)
async def get_daily_focus(day: date, session: DBSession, current_user: CurrentDBUser) -> FocusResponse:
  """The one thing an assistant chose for the day, if it has."""
  return FocusResponse(focus=await focus_service.get(session, current_user, day))


@router.patch("/{focus_id}", summary="Update Daily Focus", response_model=Focus)
async def update_daily_focus(focus_id: UUID, update: FocusUpdate, session: DBSession, current_user: CurrentDBUser) -> Focus:
  """Done, put off to the next day with its task, or let go. Open takes any of them back."""
  return await focus_service.settle(session, current_user, focus_id, update.said, update.answer)
