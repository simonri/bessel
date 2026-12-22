from collections.abc import AsyncGenerator, Iterable, Sequence
from contextlib import asynccontextmanager
from datetime import date, datetime
from enum import Enum
from typing import Any
from uuid import UUID, uuid4

from pydantic_core import to_jsonable_python
from sqlalchemy import delete, event, inspect
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.common.utils import utc_now
from api.exceptions import ConflictError
from api.memory.repository import MemoryPersonRepository
from api.memory.schemas import MemoryChangeSchema
from api.models.memory_change import MemoryChange
from api.models.memory_event import MemoryEvent
from api.models.memory_fact import MemoryFact
from api.models.memory_person import MemoryPerson
from api.models.user import User
from api.postgres import AsyncSession

type Remembered = MemoryFact | MemoryEvent | MemoryPerson

SUBJECTS: dict[str, type[Remembered]] = {"fact": MemoryFact, "event": MemoryEvent, "person": MemoryPerson}
_NOT_KEPT = {"id", "user_id", "created_at", "modified_at", "embedding", "embedding_key"}
# Bookkeeping: seeing a fact again adds these without changing what is known.
_QUIET = {"evidence", "confirmed_at", "confirm_count"}
PEOPLE = "people"


def _columns(model: type[Remembered]) -> list[str]:
  return [column.key for column in inspect(model).column_attrs if column.key not in _NOT_KEPT]


def _subject(item: Remembered) -> str:
  return next(name for name, model in SUBJECTS.items() if isinstance(item, model))


def _named(people: Iterable[MemoryPerson]) -> list[dict[str, str]]:
  return sorted(({"id": str(person.id), "name": person.name} for person in people), key=lambda person: person["id"])


def _now(item: Remembered) -> dict[str, Any]:
  # From what is loaded: a column the database filled in would otherwise be fetched here, outside the async session.
  now = {key: to_jsonable_python(item.__dict__.get(key)) for key in _columns(type(item))}
  return now | {PEOPLE: _named(item.__dict__[PEOPLE])} if PEOPLE in item.__dict__ else now


def _was(item: Remembered) -> dict[str, Any]:
  state = inspect(item)
  was: dict[str, Any] = {}
  if PEOPLE in item.__dict__:
    people = state.attrs[PEOPLE].history
    was[PEOPLE] = _named([*(people.unchanged or ()), *(people.deleted or ())])
  for key in _columns(type(item)):
    history = state.attrs[key].history
    was[key] = to_jsonable_python(history.deleted[0] if history.deleted else item.__dict__.get(key))
  return was


def _differs(before: dict[str, Any] | None, after: dict[str, Any]) -> bool:
  if before is None:
    return True
  # Changes written down before people were have none to compare.
  return any(before[key] != after[key] for key in after if key in before and key not in _QUIET)


@asynccontextmanager
async def recorded(session: AsyncSession, user: User) -> AsyncGenerator[None]:
  """Writes down every fact, event and person that changes inside the block, as one batch. When the block fails nothing
  in it is kept, also where the request goes on and commits."""
  touched: dict[Remembered, dict[str, Any] | None] = {}

  def before_flush(sync_session: Session, *_: object) -> None:
    for item in sync_session.new:
      if isinstance(item, MemoryFact | MemoryEvent | MemoryPerson):
        touched.setdefault(item, None)
    for item in sync_session.dirty:
      if isinstance(item, MemoryFact | MemoryEvent | MemoryPerson) and item not in touched:
        touched[item] = _was(item)

  async with session.begin_nested():
    event.listen(session.sync_session, "before_flush", before_flush)
    try:
      yield
      await session.flush()
    finally:
      event.remove(session.sync_session, "before_flush", before_flush)

    batch_id = uuid4()
    for item, before in touched.items():
      if item not in session:
        # Added by a part that failed and was taken back.
        continue
      if inspect(item).expired:
        await session.refresh(item)
      after = _now(item)
      if _differs(before, after):
        session.add(MemoryChange(user_id=user.id, batch_id=batch_id, subject=_subject(item), subject_id=item.id, before=before, after=after))
    await session.flush()


class MemoryChangeRepository(
  RepositoryBase[MemoryChange],
  RepositoryIDMixin[MemoryChange, UUID],
  RepositoryUserMixin[MemoryChange],
):
  model = MemoryChange

  async def latest(self, user_id: UUID, limit: int) -> Sequence[MemoryChange]:
    statement = self.get_base_statement().where(MemoryChange.user_id == user_id)
    return await self.get_all(statement.order_by(MemoryChange.created_at.desc(), MemoryChange.id).limit(limit))

  async def in_batches(self, batch_ids: Iterable[UUID]) -> Sequence[MemoryChange]:
    return await self.get_all(self.get_base_statement().where(MemoryChange.batch_id.in_(set(batch_ids))))

  async def erase(self, user_id: UUID, subject_ids: Iterable[UUID]) -> None:
    """For what the user asked to forget: the log would still tell it."""
    await self.session.execute(delete(MemoryChange).where(MemoryChange.user_id == user_id, MemoryChange.subject_id.in_(set(subject_ids))))


def _loaded(model: type[Remembered], key: str, value: Any) -> Any:
  """A stored value back as what the column holds."""
  if value is None:
    return None
  kind = inspect(model).columns[key].type.python_type
  if kind is UUID:
    return UUID(value)
  if kind is datetime or kind is date:
    return kind.fromisoformat(value)
  return kind(value) if issubclass(kind, Enum) else value


def _text(subject: str, state: dict[str, Any] | None) -> str | None:
  if state is None:
    return None
  if subject == "fact":
    return state["statement"]
  if subject == "event":
    return " - ".join(part for part in (state["title"], state["detail"], state["outcome"]) if part)
  return " - ".join(part for part in (state["name"], state["relation"], state["birthday"], state["lives_in"]) if part)


def _merges(batch: Iterable[MemoryChange]) -> set[UUID]:
  """Batches in which a person was merged into another, taking their facts along: rows can't bring that back."""
  return {change.batch_id for change in batch if change.subject == "person" and change.after["deleted_at"] is not None}


def _can_undo(change: MemoryChange, merges: set[UUID]) -> bool:
  return change.undone_at is None and not (change.subject == "person" and change.batch_id in merges)


def _about(state: dict[str, Any] | None) -> str:
  return ", ".join(person["name"] for person in (state or {}).get(PEOPLE, [])) or "nobody"


def _shown(change: MemoryChange, merges: set[UUID]) -> MemoryChangeSchema:
  before, after = change.before, change.after
  if before is None:
    action = "added"
  elif after["deleted_at"] is not None or (after.get("valid_to") is not None and before.get("valid_to") is None):
    action = "replaced" if after.get("superseded_by_id") else "ended"
  else:
    action = "changed"
  was, now = _text(change.subject, before), _text(change.subject, after)
  if before is not None and PEOPLE in before and before[PEOPLE] != after.get(PEOPLE):
    was, now = f"{was} (about {_about(before)})", f"{now} (about {_about(after)})"
  title = after["attribute"] if change.subject == "fact" else after["title"] if change.subject == "event" else after["name"]
  return MemoryChangeSchema(
    id=change.id,
    created_at=change.created_at,
    subject=change.subject,
    action=action,
    title=title,
    before=was,
    after=now if action in ("added", "changed") else None,
    sensitivity=after.get("sensitivity", "normal"),
    undone=change.undone_at is not None,
    can_undo=_can_undo(change, merges),
  )


class MemoryChangeService:
  async def latest(self, session: AsyncSession, user: User, limit: int) -> list[MemoryChangeSchema]:
    repository = MemoryChangeRepository.from_session(session)
    changes = await repository.latest(user.id, limit)
    merges = _merges(await repository.in_batches(change.batch_id for change in changes))
    return [_shown(change, merges) for change in changes]

  async def undo(self, session: AsyncSession, user: User, change_id: UUID) -> None:
    """Puts it back as it was, together with what replaced or absorbed it."""
    repository = MemoryChangeRepository.from_session(session)
    change = await repository.get_owned_or_404(change_id, user.id, not_found_message="Change not found")
    batch = await repository.in_batches([change.batch_id])
    if not _can_undo(change, _merges(batch)):
      raise ConflictError("This change can't be undone")
    together = self._belonging(change, batch)

    pairs = []
    for part in together:
      item = await session.get(SUBJECTS[part.subject], part.subject_id, populate_existing=True)
      if item is None or part.undone_at is not None or _differs(_now(item), part.after):
        raise ConflictError("It has changed again since, so it can't be put back as it was")
      if part.before is None and isinstance(item, MemoryPerson) and await MemoryPersonRepository.from_session(session).is_named(item):
        raise ConflictError(f"{item.name} is part of what is remembered, so they can't be taken back")
      pairs.append((part, item))

    try:
      async with session.begin_nested():
        # What was added goes first: it may hold the place of what it replaced.
        for part, item in sorted(pairs, key=lambda pair: pair[0].before is not None):
          if part.before is None:
            item.deleted_at = utc_now()
          else:
            now = _now(item)
            for key, value in part.before.items():
              if key == PEOPLE:
                item.people = await self._people(session, user, value)
              elif key not in _QUIET or now[key] == part.after[key]:
                # What was seen or said since stays, though the wording goes back.
                setattr(item, key, _loaded(type(item), key, value))
          part.undone_at = utc_now()
          await session.flush()
    except IntegrityError as e:
      raise ConflictError("Something newer has taken its place, so it can't be put back") from e

  async def _people(self, session: AsyncSession, user: User, named: list[dict[str, str]]) -> list[MemoryPerson]:
    ids = {UUID(person["id"]) for person in named}
    return [person for person in await MemoryPersonRepository.from_session(session).list_all(user.id) if person.id in ids]

  def _belonging(self, change: MemoryChange, batch: Sequence[MemoryChange]) -> list[MemoryChange]:
    """The change and, for facts, those tied to it: a replaced fact and its replacement are one change."""
    found, queue = {change.id: change}, [change]
    while queue:
      part = queue.pop()
      for other in batch:
        tied = str(other.subject_id) == part.after.get("superseded_by_id") or str(part.subject_id) == other.after.get("superseded_by_id")
        if other.id not in found and tied:
          found[other.id] = other
          queue.append(other)
    return list(found.values())


memory_change_service = MemoryChangeService()
