from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any
from uuid import UUID, uuid4

from api.briefing.repository import BriefingRepository
from api.briefing.schemas import BriefingItem, BriefingSchema, NewItem, PastBriefing, PastItem
from api.exceptions import ConflictError, ResourceNotFound, ValidationError
from api.focus.service import focus_service
from api.mcp.dates import waking_day_for
from api.models.briefing import Briefing, ItemState
from api.models.question import StepKind
from api.models.task import Task
from api.models.user import User
from api.postgres import AsyncSession
from api.tasks.assignment import has_claude
from api.tasks.repository import TaskRepository
from api.tasks.schemas import OPEN_TASK_STATUSES
from api.tasks.steps import put_back, take_step

type Item = dict[str, Any]
type Tasks = dict[UUID, Task]


def _task(item: Item, tasks: Tasks) -> Task | None:
  return tasks.get(UUID(item["task_id"])) if item["task_id"] else None


def _still_open(item: Item, tasks: Tasks, today: date) -> bool:
  """Not clicked, and its task neither closed nor put off somewhere else."""
  if item["state"] != ItemState.open:
    return False
  if item["task_id"] is None:
    return True
  task = _task(item, tasks)
  if task is None or task.status not in OPEN_TASK_STATUSES or has_claude(task):
    return False
  known = date.fromisoformat(item["task_day"]) if item["task_day"] else today
  return task.due_date is None or task.due_date <= max(known, today)


def _due(task: Task | None, today: date) -> bool:
  return task is not None and task.due_date is not None and task.due_date <= today


def _shown(briefing: Briefing, tasks: Tasks, today: date, focus_task: UUID | None = None) -> BriefingSchema:
  return BriefingSchema(
    id=briefing.id,
    day=briefing.day,
    items=[
      BriefingItem(
        id=item["id"],
        title=item["title"],
        why=item["why"],
        task_id=item["task_id"],
        url=item["url"],
        moves_task=_due(_task(item, tasks), today),
      )
      for item in briefing.items
      if _still_open(item, tasks, today) and (focus_task is None or item["task_id"] != str(focus_task))
    ],
    closing=briefing.closing,
  )


def _same(item: Item, other: Item) -> bool:
  return item["title"] == other["title"] if item["task_id"] is None else item["task_id"] == other["task_id"]


class BriefingService:
  async def _tasks(self, session: AsyncSession, user: User, briefings: Sequence[Briefing]) -> Tasks:
    ids = {UUID(item["task_id"]) for briefing in briefings for item in briefing.items if item["task_id"]}
    return {task.id: task for task in await TaskRepository.from_session(session).list_by_ids_for_user(list(ids), user.id)} if ids else {}

  async def get(self, session: AsyncSession, user: User, day: date) -> BriefingSchema | None:
    briefing = await BriefingRepository.from_session(session).for_day(user.id, day)
    if briefing is None:
      return None
    # The day's one thing already stands first on Today.
    focus = await focus_service.get(session, user, day)
    return _shown(briefing, await self._tasks(session, user, [briefing]), waking_day_for(user), focus.task_id if focus else None)

  async def history(self, session: AsyncSession, user: User, days: int) -> list[PastBriefing]:
    briefings = await BriefingRepository.from_session(session).since(user.id, waking_day_for(user) - timedelta(days=days - 1))
    tasks = await self._tasks(session, user, briefings)

    def closed(item: Item) -> bool:
      task = _task(item, tasks)
      return item["task_id"] is not None and (task is None or task.status not in OPEN_TASK_STATUSES)

    return [
      PastBriefing(
        day=briefing.day,
        items=[PastItem(title=item["title"], task_id=item["task_id"], state=item["state"], task_closed=closed(item)) for item in briefing.items],
        closing=briefing.closing,
      )
      for briefing in briefings
    ]

  async def leave(self, session: AsyncSession, user: User, items: Sequence[NewItem], closing: str | None) -> BriefingSchema:
    """Puts today's list on Today, or a new one in its place. What was already clicked stays clicked."""
    today = waking_day_for(user)
    closing = (closing or "").strip() or None
    new = [await self._checked(session, user, item) for item in items]
    if any(_same(item, other) for i, item in enumerate(new) for other in new[:i]):
      raise ValidationError("The same thing is there twice")
    briefing = await BriefingRepository.from_session(session).for_day(user.id, today)
    if briefing is None:
      briefing = Briefing(user_id=user.id, day=today, items=new, closing=closing)
      session.add(briefing)
    else:
      clicked = [item for item in briefing.items if item["state"] != ItemState.open]
      briefing.items = [next((old for old in clicked if _same(old, item)), item) for item in new]
      briefing.closing = closing
    await session.flush()
    return _shown(briefing, await self._tasks(session, user, [briefing]), today)

  async def _checked(self, session: AsyncSession, user: User, item: NewItem) -> Item:
    task = None
    if item.task_id:
      task = await TaskRepository.from_session(session).get_owned_or_404(item.task_id, user.id, not_found_message=f"No task {item.task_id}")
      if task.status not in OPEN_TASK_STATUSES:
        raise ValidationError(f"{task.title!r} is already closed")
    return {
      **item.model_dump(mode="json"),
      "id": str(uuid4()),
      "task_day": task.due_date.isoformat() if task and task.due_date else None,
      "state": ItemState.open,
      "taken": None,
    }

  async def settle(self, session: AsyncSession, user: User, briefing_id: UUID, item_id: UUID, state: ItemState) -> None:
    briefing = await BriefingRepository.from_session(session).locked(briefing_id, user.id)
    item = next((item for item in briefing.items if item["id"] == str(item_id)), None) if briefing else None
    if briefing is None or item is None:
      raise ResourceNotFound("This isn't in the briefing any more")
    if (item["state"] == ItemState.open) == (state == ItemState.open):
      raise ConflictError("This is already open" if state == ItemState.open else "This is already dealt with")
    task = _task(item, await self._tasks(session, user, [briefing]))
    taken = None
    if state == ItemState.open:
      if task and item["taken"]:
        await put_back(session, task, item["taken"])
    elif task and task.status in OPEN_TASK_STATUSES:
      taken = await self._act(session, task, state, waking_day_for(user))
    briefing.items = [{**item, "state": state, "taken": taken} if other is item else other for other in briefing.items]
    await session.flush()

  async def _act(self, session: AsyncSession, task: Task, state: ItemState, today: date) -> dict[str, Any] | None:
    if state == ItemState.done:
      return await take_step(session, task, StepKind.done)
    return await take_step(session, task, StepKind.move, today + timedelta(days=1)) if _due(task, today) else None


briefing_service = BriefingService()
