from typing import Any
from uuid import UUID

from api.common.utils import utc_now
from api.exceptions import ConflictError, ResourceNotFound, ValidationError
from api.lookups.repository import LookupRepository
from api.lookups.schemas import ClosedLookups, LookupAnswer, LookupAsked, LookupSchema, LookupsResponse, LookupState, LookupTask, LookupUpdate, NewReminder
from api.models.lookup import EntryKind, Lookup
from api.models.user import User
from api.postgres import AsyncSession
from api.tasks.repository import TaskRepository
from api.tasks.schemas import MAX_DESCRIPTION, OPEN_TASK_STATUSES, TaskCreate
from api.tasks.service import task_service

MAX_TRIES = 3
# A conversation longer than this is a new question.
MAX_TURNS = 20

_ORDER = [LookupState.answered, LookupState.stuck, LookupState.waiting]


def _state(lookup: Lookup) -> LookupState:
  if lookup.closed_at:
    return LookupState.closed
  if lookup.entries[-1]["kind"] == EntryKind.found:
    return LookupState.answered
  return LookupState.stuck if lookup.tries >= MAX_TRIES else LookupState.waiting


def _turn(lookup: Lookup) -> int:
  return sum(entry["kind"] == EntryKind.asked for entry in lookup.entries)


def _shown(lookup: Lookup) -> LookupSchema:
  state = _state(lookup)
  return LookupSchema(
    id=lookup.id,
    question=lookup.question,
    state=state,
    new=state in (LookupState.answered, LookupState.stuck) and lookup.seen_at is None,
    turn=_turn(lookup),
    tries=lookup.tries,
    entries=lookup.entries,
    created_at=lookup.created_at,
    closed_at=lookup.closed_at,
  )


def _asked(text: str) -> dict[str, Any]:
  return {"kind": EntryKind.asked, "text": text, "at": utc_now().isoformat()}


class LookupService:
  async def open(self, session: AsyncSession, user: User) -> LookupsResponse:
    repo = LookupRepository.from_session(session)
    shown = [_shown(lookup) for lookup in await repo.open(user.id)]
    # Latest first within each, so a new answer is never below an old one.
    shown.sort(key=lambda lookup: lookup.entries[-1].at, reverse=True)
    shown.sort(key=lambda lookup: (not lookup.new, _ORDER.index(lookup.state)))
    _, closed = await repo.closed(user.id, None, limit=1)
    return LookupsResponse(open=shown, closed=closed)

  async def closed(self, session: AsyncSession, user: User, search: str | None, limit: int, page: int = 1) -> ClosedLookups:
    found, total = await LookupRepository.from_session(session).closed(user.id, search, limit, page)
    return ClosedLookups(items=[_shown(lookup) for lookup in found], total_count=total)

  async def ask(self, session: AsyncSession, user: User, text: str) -> LookupAsked:
    alike = await LookupRepository.from_session(session).alike(user.id, text)
    answered = next((lookup for lookup in alike if any(entry["kind"] == EntryKind.found for entry in lookup.entries)), None)
    lookup = Lookup(user_id=user.id, question=text, entries=[_asked(text)], tries=0)
    session.add(lookup)
    await session.flush()
    return LookupAsked(lookup=_shown(lookup), earlier=_shown(answered) if answered else None)

  async def follow_up(self, session: AsyncSession, user: User, lookup_id: UUID, text: str) -> LookupSchema:
    """Asks more in the same conversation, which opens it again if it was closed."""
    lookup = await self._find(session, user, lookup_id)
    if _turn(lookup) >= MAX_TURNS:
      raise ValidationError("This conversation is long enough: ask it as something new")
    lookup.entries = [*lookup.entries, _asked(text)]
    lookup.tries, lookup.seen_at, lookup.closed_at = 0, None, None
    await session.flush()
    return _shown(lookup)

  async def update(self, session: AsyncSession, user: User, lookup_id: UUID, change: LookupUpdate) -> LookupSchema:
    lookup = await self._find(session, user, lookup_id)
    if change.closed is not None:
      lookup.closed_at = (lookup.closed_at or utc_now()) if change.closed else None
    if change.seen:
      lookup.seen_at = lookup.seen_at or utc_now()
    if change.again:
      if _state(lookup) != LookupState.stuck:
        raise ConflictError("This isn't waiting for you to say so")
      lookup.tries, lookup.seen_at = 0, None
    await session.flush()
    return _shown(lookup)

  async def answer(self, session: AsyncSession, user: User, answer: LookupAnswer) -> LookupSchema:
    lookup = await self._find(session, user, answer.lookup_id)
    state = _state(lookup)
    if state == LookupState.closed:
      raise ConflictError("The user has closed this")
    if answer.turn != _turn(lookup):
      raise ConflictError("The user has written more since: read it again with get_lookups")
    if state == LookupState.stuck and not answer.found:
      raise ConflictError("Looked for often enough: the user decides whether to go on")
    entry = answer.model_dump(mode="json", exclude={"lookup_id", "turn", "found", "task_ids", "answer", "reminder"})
    entry |= {"kind": EntryKind.found if answer.found else EntryKind.missing, "text": answer.answer, "at": utc_now().isoformat()}
    entry["tasks"] = await self._linked(session, user, answer.task_ids)
    if answer.reminder:
      entry["reminder"] = await self._remind(session, user, lookup, answer.reminder)
    lookup.entries = [*lookup.entries, entry]
    lookup.tries = 0 if answer.found else lookup.tries + 1
    lookup.seen_at = None
    await session.flush()
    return _shown(lookup)

  async def _linked(self, session: AsyncSession, user: User, task_ids: list[UUID]) -> list[dict[str, Any]]:
    tasks = {task.id: task for task in await TaskRepository.from_session(session).list_by_ids_for_user(task_ids, user.id)}
    if unknown := [str(task_id) for task_id in task_ids if task_id not in tasks]:
      raise ValidationError(f"No such task: {', '.join(unknown)}")
    return [{"task_id": str(task_id), "title": tasks[task_id].title} for task_id in dict.fromkeys(task_ids)]

  async def _remind(self, session: AsyncSession, user: User, lookup: Lookup, reminder: NewReminder) -> dict[str, Any]:
    """A task for the day it matters; the one from an earlier answer is moved rather than doubled."""
    earlier = next((entry["reminder"]["task_id"] for entry in reversed(lookup.entries) if entry.get("reminder")), None)
    task = next(iter(await TaskRepository.from_session(session).list_by_ids_for_user([UUID(earlier)], user.id)), None) if earlier else None
    if task and task.status in OPEN_TASK_STATUSES:
      await task_service.update(session, task, {"title": reminder.title, "due_date": reminder.due})
    else:
      task = await task_service.create(session, user.id, TaskCreate(title=reminder.title, due_date=reminder.due, description=lookup.question))
    return {**reminder.model_dump(mode="json"), "task_id": str(task.id)}

  async def make_task(self, session: AsyncSession, user: User, lookup_id: UUID) -> LookupTask:
    """The answer goes along into a task, and the question is done with."""
    lookup = await self._find(session, user, lookup_id)
    if lookup.closed_at:
      raise ConflictError("This is already closed")
    found = next((entry for entry in reversed(lookup.entries) if entry["kind"] == EntryKind.found), None)
    title = (found or {}).get("next_step") or lookup.question
    task = await task_service.create(session, user.id, TaskCreate(title=title[:500], description=self._notes(lookup, found)))
    lookup.closed_at = utc_now()
    await session.flush()
    return LookupTask(task_id=task.id, task_title=task.title)

  def _notes(self, lookup: Lookup, found: dict[str, Any] | None) -> str:
    if found is None:
      return lookup.question
    sources = [f"- [{source['label']}]({source['url']})" if source.get("url") else f"- {source['label']}" for source in found["sources"]]
    parts = [lookup.question, found["text"], found.get("details"), found.get("unsure") and f"Not certain: {found['unsure']}", "\n".join(sources)]
    return "\n\n".join(part for part in parts if part)[:MAX_DESCRIPTION]

  async def _find(self, session: AsyncSession, user: User, lookup_id: UUID) -> Lookup:
    lookup = await LookupRepository.from_session(session).locked(lookup_id, user.id)
    if lookup is None:
      raise ResourceNotFound("This is gone")
    return lookup


lookup_service = LookupService()
