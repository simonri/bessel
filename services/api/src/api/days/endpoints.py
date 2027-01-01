from typing import Annotated

from fastapi import APIRouter, Query

from api.days.schemas import DayPeriodsResponse
from api.days.service import days_service
from api.exceptions import ValidationError
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/days", tags=["days"])

MAX_WINDOW_SECS = 372 * 86400


@router.get("/periods", summary="Get Day Periods", response_model=DayPeriodsResponse)
async def get_day_periods(
  session: DBSession,
  current_user: CurrentDBUser,
  start_ts: Annotated[int, Query(description="Start of the window (Unix epoch seconds, inclusive).")],
  end_ts: Annotated[int, Query(description="End of the window (Unix epoch seconds, exclusive), at most a year later.")],
) -> DayPeriodsResponse:
  if not 0 < end_ts - start_ts <= MAX_WINDOW_SECS:
    raise ValidationError("The window must be positive and at most a year", status_code=422)
  return DayPeriodsResponse(periods=await days_service.periods(session, current_user.id, start_ts, end_ts))
