from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from api.lookups.schemas import ClosedLookups, LookupAsked, LookupCreate, LookupSchema, LookupsResponse, LookupTask, LookupUpdate
from api.lookups.service import lookup_service
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/lookups", tags=["lookups"])


@router.get("", summary="List Lookups", response_model=LookupsResponse)
async def list_lookups(session: DBSession, current_user: CurrentDBUser) -> LookupsResponse:
  """What the user wonders and hasn't closed, with what was found."""
  return await lookup_service.open(session, current_user)


@router.get("/closed", summary="List Closed Lookups", response_model=ClosedLookups)
async def list_closed_lookups(
  session: DBSession,
  current_user: CurrentDBUser,
  search: Annotated[str | None, Query(max_length=200)] = None,
  limit: Annotated[int, Query(ge=1, le=100)] = 50,
  page: Annotated[int, Query(ge=1)] = 1,
) -> ClosedLookups:
  """Earlier questions and their answers, the latest closed first."""
  return await lookup_service.closed(session, current_user, search, limit, page)


@router.post("", summary="Ask Lookup", response_model=LookupAsked, status_code=201)
async def ask_lookup(body: LookupCreate, session: DBSession, current_user: CurrentDBUser) -> LookupAsked:
  """Leaves something for an assistant to find out in the night."""
  return await lookup_service.ask(session, current_user, body.text)


@router.post("/{lookup_id}/follow-up", summary="Follow Up Lookup", response_model=LookupSchema)
async def follow_up_lookup(lookup_id: UUID, body: LookupCreate, session: DBSession, current_user: CurrentDBUser) -> LookupSchema:
  """Asks more in the same conversation."""
  return await lookup_service.follow_up(session, current_user, lookup_id, body.text)


@router.patch("/{lookup_id}", summary="Update Lookup", response_model=LookupSchema)
async def update_lookup(lookup_id: UUID, body: LookupUpdate, session: DBSession, current_user: CurrentDBUser) -> LookupSchema:
  """Close it, take that back, mark the answer as seen, or have it looked for some more."""
  return await lookup_service.update(session, current_user, lookup_id, body)


@router.post("/{lookup_id}/task", summary="Make Lookup A Task", response_model=LookupTask)
async def make_lookup_a_task(lookup_id: UUID, session: DBSession, current_user: CurrentDBUser) -> LookupTask:
  """Moves the answer into a new task and closes the question."""
  return await lookup_service.make_task(session, current_user, lookup_id)
