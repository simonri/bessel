from datetime import date
from typing import Annotated
from uuid import UUID

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.dates import DAY_HELP, check_order, parse_day, today_for, zone_for
from api.mcp.tools.common import ToolSpec, read, write
from api.memory.changes import recorded
from api.memory.events import memory_event_service
from api.memory.people import memory_people_service
from api.memory.schemas import (
  Birthday,
  EventBrief,
  FactChange,
  MemoryEventsResponse,
  MemoryFactSchema,
  MemoryProfile,
  MemoryReview,
  NewEvent,
  NewFact,
  PersonDetail,
  PersonDossier,
  PersonUpdate,
  RememberResponse,
  ReviseResponse,
  SaveEventsResponse,
  Social,
)
from api.memory.service import memory_service
from api.models.memory_fact import MemorySensitivity, MemoryStatus


async def get_profile(
  ctx: Context,
  sensitive: Annotated[
    list[MemorySensitivity] | None,
    Field(
      description=(
        "Sensitive kinds this task needs, e.g. ['health'] for sleep or training, ['money'] for spending. "
        + "Leave out what the task doesn't touch: it stays out of answers that have nothing to do with it."
      ),
    ),
  ] = None,
) -> MemoryProfile:
  """Who the user is: what matters most about them, by area, what happened lately and is coming, the people in their
  life, and every area known about.

  Read it before anything else in a conversation, so you never ask for or guess what is already known, and never
  bring up what they declined. Before asking the user anything, search_memory for it first: they have answered
  hundreds of questions already.
  """
  async with user_session(ctx) as (session, user):
    zone = zone_for(user)
    return await memory_service.profile(session, user, today=today_for(user), tz=zone, sensitive=sensitive or ())


EVIDENCE_SHOWN = 3
EVENTS_FOUND = 5


class MemorySearch(Schema):
  facts: list[MemoryFactSchema] = Field(description="Each with its newest evidence.")
  events: list[EventBrief] = Field(
    description="What happened, to the user or people they know, that mentions every word of the query, newest first; get_timeline has the rest."
  )
  total: int | None = Field(description="How many facts match in all, when there is no query: go through them with offset.")


async def search_memory(
  ctx: Context,
  query: Annotated[
    str | None,
    Field(
      # Each word is its own match expression over every fact.
      max_length=500,
      description=(
        "Words to look for, any of them, e.g. 'hyra boende mat' or 'mamma födelsedag'; facts mentioning most come first. "
        + "Word forms and compounds match ('hyra' finds 'hyresfritt'), but not other words for the same thing, so "
        + "include a few."
      ),
    ),
  ] = None,
  area: Annotated[str | None, Field(description="Only this area and the ones under it, e.g. 'kropp'.")] = None,
  status: Annotated[MemoryStatus | None, Field(description="e.g. 'hypothesis' for the guesses still to test.")] = None,
  as_of: Annotated[date | None, Field(description="What was true on this day, including facts that have since changed.")] = None,
  include_past: Annotated[bool, Field(description="Also facts that ended, were replaced or were rejected.")] = False,
  limit: Annotated[int, Field(ge=1, le=200)] = 50,
  offset: Annotated[int, Field(ge=0, description="How many to skip, to go on from where the last answer stopped.")] = 0,
) -> MemorySearch:
  """Look up what is known about the user beyond the profile, with each fact's evidence and history. For a person use
  get_person, for a period get_timeline."""
  async with user_session(ctx) as (session, user):
    filters = {"area": area, "status": status, "as_of": as_of, "include_past": include_past}
    facts = await memory_service.search(session, user, query=query, **filters, limit=limit, offset=offset)
    total = None if query else await memory_service.count(session, user, **filters)
    events = (await memory_event_service.timeline(session, user, query=query, lives=True, limit=EVENTS_FOUND))[0] if query and not area else []
  trimmed = [fact.model_copy(update={"evidence": fact.evidence[-EVIDENCE_SHOWN:]}) for fact in facts]
  return MemorySearch(facts=trimmed, events=events, total=total)


async def get_person(
  ctx: Context,
  name: Annotated[str, Field(min_length=1, max_length=200, description="Any name the user has for them: first name, full name or nickname.")],
) -> PersonDossier:
  """Everything the user knows about someone: who they are, their life story, every fact and event with them, their
  contact card and social accounts, and calendar events with them, past and coming.

  Call it whenever the user names a person, before answering, and never ask who that is first. Facts are marked with how
  sensitive they are: leave private ones out of reports and of answers about something else. To go further, search
  the user's mail and messages for the same name, and the diary with get_timeline(query=their name).
  """
  async with user_session(ctx) as (session, user):
    return await memory_people_service.dossier(session, user, name, tz=zone_for(user))


async def save_person(
  ctx: Context,
  name: Annotated[str, Field(min_length=1, max_length=200, pattern=r"\w", description="Who: a name they are known by, or a new person's full name.")],
  relation: Annotated[str | None, Field(max_length=300, description="Who they are to the user, in a few words: 'twin brother'.")] = None,
  aliases: Annotated[list[str] | None, Field(max_length=20, description="Everything else they are called. Replaces the list, so send all.")] = None,
  new_name: Annotated[str | None, Field(max_length=200, description="To rename them.")] = None,
  birthday: Annotated[Birthday | None, Field()] = None,
  lives_in: Annotated[str | None, Field(max_length=200, description="Where they live now: city and country.")] = None,
  socials: Annotated[list[Social] | None, Field(max_length=20, description="Their accounts. Replaces the list, so send all.")] = None,
  contact_id: Annotated[UUID | None, Field(description="Their entry in the address book, from find_contacts.")] = None,
  same_as: Annotated[UUID | None, Field(description="Another person's id: `name` turns out to be them, so the two become one.")] = None,
) -> PersonDetail:
  """Add someone in the user's life, or change their card: names, who they are, birthday, home and social accounts. Their
  life story goes in save_events with `about`, and the rest of what is known in remember with `people`; both add anyone
  new by themselves."""
  changes = {"relation": relation, "aliases": aliases, "name": new_name, "contact_id": contact_id}
  changes |= {"birthday": birthday, "lives_in": lives_in, "socials": socials}
  async with user_session(ctx) as (session, user), recorded(session, user):
    person = await memory_people_service.save(session, user, name, PersonUpdate(**{key: value for key, value in changes.items() if value is not None}))
    return await memory_people_service.merge(session, user, person.id, same_as) if same_as else person


async def get_timeline(
  ctx: Context,
  start: Annotated[str | None, Field(description=f"From this day: {DAY_HELP}. Leave out for as far back as it goes.")] = None,
  end: Annotated[str | None, Field(description="To this day, the same way. Leave out to include what is coming.")] = None,
  query: Annotated[str | None, Field(max_length=300, description="Only what mentions all of these words.")] = None,
  person: Annotated[str | None, Field(max_length=200, description="What this person was part of, and their own life; never diary entries or chapters.")] = None,
  diary: Annotated[bool, Field(description="Include the diary entries of each day and the chapters that sum up weeks and months.")] = True,
  limit: Annotated[int, Field(ge=1, le=200)] = 50,
  offset: Annotated[int, Field(ge=0)] = 0,
) -> MemoryEventsResponse:
  """What happened in the user's life and when, newest first, and what is coming. For "what did I do in November?",
  "when did I last...?" and for being up to date. Appointments are in get_calendar_events; this is what came of them."""
  async with user_session(ctx) as (session, user):
    today = today_for(user)
    first, last = (parse_day(day, today) if day else None for day in (start, end))
    check_order(first, last)
    events, total = await memory_event_service.timeline(
      session, user, start=first, end=last, query=query, person=person, diary=diary, limit=limit, offset=offset
    )
  return MemoryEventsResponse(events=events, total=total)


async def save_events(ctx: Context, events: Annotated[list[NewEvent], Field(min_length=1, max_length=25)]) -> SaveEventsResponse:
  """Put something that happened, or will, on the user's timeline: a trip, a meeting that mattered, a decision, a first
  time. With `about` it goes on that person's own timeline: what they told about their past, or news about them. What stays
  true belongs in remember instead; often one thing gives both.

  A choice that matters is a decision: the options, why this one and what the user expects in detail, and review_on for
  when to look back. The same event told again corrects it, as does event_id. Never copy other people's messages."""
  async with user_session(ctx) as (session, user), recorded(session, user):
    return SaveEventsResponse(results=await memory_event_service.save(session, user, events))


async def review_memory(ctx: Context) -> MemoryReview:
  """What in memory needs care: likely duplicates, important facts not confirmed for long, facts with evidence against
  them, guesses that went nowhere, days stored as facts, and people not linked up. It looks through everything, so use it
  to consolidate rather than reading all facts. Merge and end with revise_memory, but let the user decide first about
  anything they said themselves or that is in the profile."""
  async with user_session(ctx) as (session, user):
    return await memory_service.review(session, user, today=today_for(user))


async def remember(
  ctx: Context,
  facts: Annotated[list[NewFact], Field(min_length=1, max_length=25)],
) -> RememberResponse:
  """Store what you learned about the user: anything, from their shoe size to what comes before their late nights.

  One fact per attribute in an area: the same fact again only confirms it, and a different value for an attribute already known
  comes back as a conflict for you to settle with revise_memory. Look at `similar` on what was added: merge where two
  facts say the same, and fix whichever is wrong where they disagree. Store observations with their evidence, not
  judgements of the user; what the user says wins over what you inferred, and an inference must name the facts it was
  checked against in based_on. About other people keep only what matters for the user's relationship with them,
  never message contents, and name those a fact is about in `people`. What happened on one day goes in save_events.
  """
  async with user_session(ctx) as (session, user), recorded(session, user):
    results = await memory_service.remember(session, user, facts, today=today_for(user))
  return RememberResponse(results=results)


async def revise_memory(
  ctx: Context,
  changes: Annotated[list[FactChange], Field(min_length=1, max_length=25)],
) -> ReviseResponse:
  """Keep what is known true and compact: confirm, doubt, correct, replace, merge, reject or end facts.

  Nothing is deleted: a replaced or ended fact keeps its history for search_memory(include_past or as_of).
  """
  async with user_session(ctx) as (session, user), recorded(session, user):
    results = await memory_service.revise(session, user, changes, today=today_for(user))
  return ReviseResponse(results=results)


TOOLS: list[ToolSpec] = [
  read(get_profile, "Profile"),
  read(search_memory, "Search memory"),
  read(get_person, "Person", open_world=True),
  read(get_timeline, "Timeline"),
  read(review_memory, "Review memory"),
  write(remember, "Remember"),
  write(save_events, "Save events", overwrites=True),
  write(save_person, "Save person", overwrites=True),
  write(revise_memory, "Revise memory", overwrites=True),
]
