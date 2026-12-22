from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from api.contacts.keeping import user_zone
from api.memory.events import memory_event_service
from api.memory.people import memory_people_service
from api.memory.schemas import (
  EventBrief,
  MemoryEventsResponse,
  MemoryFactSchema,
  MemoryFactsResponse,
  MemoryFactUpdate,
  NewEvent,
  PeopleResponse,
  PersonDetail,
  PersonDossier,
  PersonUpdate,
)
from api.memory.service import memory_service
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/memory", tags=["memory"])


@router.get("/facts", summary="List Memory Facts", response_model=MemoryFactsResponse)
async def list_memory_facts(session: DBSession, current_user: CurrentDBUser) -> MemoryFactsResponse:
  """What assistants know about the user now, most important first."""
  return MemoryFactsResponse(facts=await memory_service.list_current(session, current_user))


@router.patch("/facts/{fact_id}", summary="Correct Memory Fact", response_model=MemoryFactSchema)
async def correct_memory_fact(fact_id: UUID, update: MemoryFactUpdate, session: DBSession, current_user: CurrentDBUser) -> MemoryFactSchema:
  """Fix a fact by hand; it then counts as the user's own correction."""
  return await memory_service.correct(session, current_user, fact_id, update)


@router.delete("/facts/{fact_id}", summary="Forget Memory Fact", status_code=204)
async def forget_memory_fact(fact_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  """Remove a fact assistants should no longer know."""
  await memory_service.forget(session, current_user, fact_id)


@router.get("/events", summary="List Memory Events", response_model=MemoryEventsResponse)
async def list_memory_events(
  session: DBSession,
  current_user: CurrentDBUser,
  query: Annotated[str | None, Query(max_length=300)] = None,
  diary: bool = True,
  limit: Annotated[int, Query(ge=1, le=200)] = 100,
  offset: Annotated[int, Query(ge=0)] = 0,
) -> MemoryEventsResponse:
  """What happened in the user's life and what is coming, newest first."""
  events, total = await memory_event_service.timeline(session, current_user, query=query, diary=diary, limit=limit, offset=offset)
  return MemoryEventsResponse(events=events, total=total)


@router.post("/events", summary="Save Memory Event", response_model=EventBrief)
async def save_memory_event(event: NewEvent, session: DBSession, current_user: CurrentDBUser) -> EventBrief:
  """Add something to the timeline, or correct it with `event_id`."""
  [saved] = await memory_event_service.save(session, current_user, [event])
  return saved.event


@router.delete("/events/{event_id}", summary="Forget Memory Event", status_code=204)
async def forget_memory_event(event_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  await memory_event_service.forget(session, current_user, event_id)


@router.get("/people", summary="List Memory People", response_model=PeopleResponse)
async def list_memory_people(session: DBSession, current_user: CurrentDBUser) -> PeopleResponse:
  """The people in the user's life that assistants know about, by name."""
  return PeopleResponse(people=await memory_people_service.list_people(session, current_user))


@router.get("/people/{person_id}", summary="Get Memory Person", response_model=PersonDossier)
async def get_memory_person(person_id: UUID, session: DBSession, current_user: CurrentDBUser) -> PersonDossier:
  """Everything known about someone, as an assistant gets it."""
  return await memory_people_service.dossier_of(session, current_user, person_id, tz=user_zone(current_user))


@router.patch("/people/{person_id}", summary="Update Memory Person", response_model=PersonDetail)
async def update_memory_person(person_id: UUID, update: PersonUpdate, session: DBSession, current_user: CurrentDBUser) -> PersonDetail:
  return await memory_people_service.update(session, current_user, person_id, update)


@router.delete("/people/{person_id}", summary="Forget Memory Person", status_code=204)
async def forget_memory_person(person_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  """Remove someone and what is stored of their life. Facts and events that name them stay until they are forgotten themselves."""
  await memory_people_service.forget(session, current_user, person_id)
