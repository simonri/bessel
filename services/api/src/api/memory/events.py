"""The user's timeline: what happened in their life and when, and what is coming."""

from collections.abc import Sequence
from datetime import date
from uuid import UUID

import structlog

from api.exceptions import ValidationError
from api.memory.changes import MemoryChangeRepository
from api.memory.evidence import merged_evidence
from api.memory.names import name_words
from api.memory.people import event_brief, matching, memory_people_service
from api.memory.repository import MemoryEventRepository, MemoryPersonRepository
from api.memory.schemas import EventBrief, NewEvent, SavedEvent
from api.models.memory_event import MemoryEvent, MemoryEventKind
from api.models.memory_fact import MemorySensitivity
from api.models.user import User
from api.postgres import AsyncSession

log = structlog.get_logger()


class MemoryEventService:
  async def save(self, session: AsyncSession, user: User, items: Sequence[NewEvent]) -> list[SavedEvent]:
    """Adds each event, or corrects the one it names, the diary entry of that day or the same event told again."""
    repository = MemoryEventRepository.from_session(session)
    await memory_people_service.check(session, user, [name for item in items for name in (*item.people, *([item.about] if item.about else []))])
    for item in items:
      existing = await self._existing(repository, user, item)
      if existing is not None and item.kind != existing.kind:
        raise ValidationError("An event, a diary entry and a chapter can't become one another; save it as a new one")
    results = []
    for item in items:
      people = await memory_people_service.named(session, user, item.people)
      about = (await memory_people_service.named(session, user, [item.about]))[0] if item.about else None
      event = await self._existing(repository, user, item)
      outcome = "updated" if event is not None else "added"
      if event is None:
        event = MemoryEvent(user_id=user.id, evidence=[], people=[])
        session.add(event)
      # The same event told again adds to what is known; only naming it, or a day or chapter, replaces the whole.
      again = outcome == "updated" and item.event_id is None and item.kind == MemoryEventKind.event
      values = {
        "about": about,
        "about_id": about.id if about else None,
        "category": item.category,
        "precision": item.precision,
        "approximate": item.approximate,
        "ended_on": item.ended_on,
        "detail": (item.detail or "").strip() or None,
        "importance": item.importance,
        "sensitivity": item.sensitivity,
        "review_on": item.review_on,
        "outcome": (item.outcome or "").strip() or None,
        "people": people,
      }
      for field, value in values.items():
        if not again or field in item.model_fields_set:
          setattr(event, field, value)
      event.kind, event.happened_on, event.title = item.kind, item.happened_on, item.title.strip()
      event.evidence = merged_evidence(event.evidence, item.evidence)
      await session.flush()
      results.append(SavedEvent(outcome=outcome, event=event_brief(event)))
    return results

  async def _existing(self, repository: MemoryEventRepository, user: User, item: NewEvent) -> MemoryEvent | None:
    if item.event_id is not None:
      event = await repository.get_owned_or_404(item.event_id, user.id, not_found_message=f"No event {item.event_id}")
      if item.kind == MemoryEventKind.day and item.happened_on != event.happened_on and await repository.diary_entry(user.id, item.happened_on):
        raise ValidationError(f"{item.happened_on} already has a diary entry")
      return event
    if item.kind == MemoryEventKind.day:
      return await repository.diary_entry(user.id, item.happened_on)
    if item.kind == MemoryEventKind.chapter:
      overlapping = await repository.list_between(user.id, start=item.happened_on, end=item.ended_on)
      return next((e for e in overlapping if e.kind == item.kind and (e.happened_on, e.ended_on) == (item.happened_on, item.ended_on)), None)
    same_day = await repository.list_between(user.id, start=item.happened_on, end=item.happened_on)
    return next(
      (
        e
        for e in same_day
        if e.kind == item.kind
        and e.happened_on == item.happened_on
        and name_words(e.title) == name_words(item.title)
        and (bool(matching(item.about, [e.about])) if item.about and e.about else item.about is None and e.about is None)
      ),
      None,
    )

  async def timeline(
    self,
    session: AsyncSession,
    user: User,
    *,
    start: date | None = None,
    end: date | None = None,
    query: str | None = None,
    person: str | None = None,
    diary: bool = True,
    kind: MemoryEventKind | None = None,
    lives: bool = False,
    min_importance: int = 1,
    limit: int,
    offset: int = 0,
    sensitive: Sequence[MemorySensitivity] | None = None,
  ) -> tuple[list[EventBrief], int]:
    """The user's own events overlapping the days, newest first, and how many there are in all; with `person`, those they
    were part of and their own life, never the user's days and chapters; with `lives`, everyone's. Without `diary`, only
    what happened: no days or chapters. `sensitive` None shows every kind."""
    events = await MemoryEventRepository.from_session(session).list_between(user.id, start=start, end=end)
    who: set[UUID] | None = None
    if person is not None:
      who = {match.id for match in matching(person, await MemoryPersonRepository.from_session(session).list_all(user.id))}
    words = set(name_words(query)) if query else set()

    def fits(event: MemoryEvent) -> bool:
      if (event.kind != MemoryEventKind.event and not diary) or event.importance < min_importance:
        return False
      if kind is not None and event.kind != kind:
        return False
      if sensitive is not None and event.sensitivity not in {MemorySensitivity.normal, *sensitive}:
        return False
      if who is None and event.about_id is not None and not lives:
        return False
      if who is not None and (event.kind != MemoryEventKind.event or not who & {event.about_id, *(p.id for p in event.people)}):
        return False
      text = f"{event.title} {event.detail or ''} {' '.join(p.name for p in (*event.people, *([event.about] if event.about else [])))}".casefold()
      return all(word in text for word in words)

    found = [event for event in events if fits(event)]
    return [event_brief(event) for event in found[offset : offset + limit]], len(found)

  async def forget(self, session: AsyncSession, user: User, event_id: UUID) -> None:
    event = await MemoryEventRepository.from_session(session).get_owned_or_404(event_id, user.id, not_found_message="Event not found")
    event.set_deleted_at()
    await MemoryChangeRepository.from_session(session).erase(user.id, [event.id])
    await session.flush()


memory_event_service = MemoryEventService()
