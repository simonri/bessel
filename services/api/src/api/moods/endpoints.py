from datetime import timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from api.common.utils import utc_now
from api.models.mood import MoodMark
from api.moods.repository import MoodRepository
from api.moods.schemas import MoodSchema, MoodsResponse, MoodUpdate, NewMood
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/moods", tags=["moods"])


def shown(mark: MoodMark) -> MoodSchema:
  return MoodSchema(id=mark.id, mood=mark.mood, why=mark.why, at=mark.created_at)


@router.get("", summary="List Moods", response_model=MoodsResponse)
async def list_moods(session: DBSession, current_user: CurrentDBUser, hours: Annotated[int, Query(ge=1, le=24 * 90)] = 24) -> MoodsResponse:
  marks = await MoodRepository.from_session(session).since(current_user.id, utc_now() - timedelta(hours=hours))
  return MoodsResponse(moods=[shown(mark) for mark in marks])


@router.post("", summary="Mark Mood", response_model=MoodSchema)
async def mark_mood(body: NewMood, session: DBSession, current_user: CurrentDBUser) -> MoodSchema:
  mark = MoodMark(user_id=current_user.id, mood=body.mood)
  session.add(mark)
  await session.flush()
  return shown(mark)


@router.patch("/{mood_id}", summary="Say Why", response_model=MoodSchema)
async def say_why(mood_id: UUID, body: MoodUpdate, session: DBSession, current_user: CurrentDBUser) -> MoodSchema:
  mark = await MoodRepository.from_session(session).get_owned_or_404(mood_id, current_user.id, not_found_message="Mood not found")
  mark.why = body.why.strip() or None
  await session.flush()
  return shown(mark)


@router.delete("/{mood_id}", summary="Take Back Mood", status_code=204)
async def take_back_mood(mood_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  mark = await MoodRepository.from_session(session).get_owned_or_404(mood_id, current_user.id, not_found_message="Mood not found")
  mark.set_deleted_at()
  await session.flush()
