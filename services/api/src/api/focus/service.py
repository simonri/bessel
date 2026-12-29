from collections.abc import Sequence
from datetime import date, timedelta
from uuid import UUID

from api.common.utils import utc_now
from api.exceptions import ResourceNotFound
from api.focus.repository import DailyFocusRepository
from api.focus.schemas import Focus
from api.models.daily_focus import DailyFocus, FocusState
from api.models.question import StepKind
from api.models.user import User
from api.postgres import AsyncSession
from api.tasks.assignment import has_claude
from api.tasks.repository import TaskRepository
from api.tasks.schemas import OPEN_TASK_STATUSES
from api.tasks.steps import put_back, take_step


def _state(focus: DailyFocus) -> FocusState:
  if focus.done_at is not None or (focus.task is not None and focus.task.completed_at is not None):
    return FocusState.done
  return FocusState(focus.settled) if focus.settled else FocusState.open


def _shown(focus: DailyFocus) -> Focus:
  state = _state(focus)
  return Focus(
    id=focus.id,
    day=focus.day,
    title=focus.title,
    why=focus.why,
    task_id=focus.task_id,
    done=state == FocusState.done,
    state=state,
    url=focus.url,
    asks=focus.asks,
    answer=focus.answer,
  )


class FocusService:
  async def get(self, session: AsyncSession, user: User, day: date) -> Focus | None:
    focus = await DailyFocusRepository.from_session(session).for_day(user.id, day)
    # Handed to Claude since, it is no longer the user's to do.
    return _shown(focus) if focus and not has_claude(focus.task) else None

  async def history(self, session: AsyncSession, user: User, start: date, end: date) -> Sequence[Focus]:
    return [_shown(focus) for focus in await DailyFocusRepository.from_session(session).between(user.id, start, end)]

  async def choose(
    self, session: AsyncSession, user: User, day: date, *, title: str, why: str | None, task_id: UUID | None, url: str | None = None, asks: str | None = None
  ) -> Focus:
    """Sets the day's focus, or changes it. Another title starts it over as not done."""
    task = await TaskRepository.from_session(session).get_owned_or_404(task_id, user.id, not_found_message=f"No task {task_id}") if task_id else None
    focus = await DailyFocusRepository.from_session(session).for_day(user.id, day)
    if focus is None:
      focus = DailyFocus(user_id=user.id, day=day, title=title)
      session.add(focus)
    elif focus.title != title:
      focus.done_at = focus.settled = focus.taken = focus.answer = None
    focus.url, focus.asks = url, asks
    focus.title, focus.why = title, why
    focus.task, focus.task_id = task, task_id
    await session.flush()
    return _shown(focus)

  async def settle(self, session: AsyncSession, user: User, focus_id: UUID, state: FocusState, answer: str | None = None) -> Focus:
    """How it went. Saying the same thing again changes nothing."""
    focus = await DailyFocusRepository.from_session(session).locked(focus_id, user.id)
    if focus is None:
      raise ResourceNotFound("Focus not found")
    if answer is not None:
      focus.answer = answer.strip() or None
    if state != (FocusState.done if focus.done_at else focus.settled or FocusState.open):
      if focus.settled == FocusState.moved:
        await self._take_back(session, focus)
      focus.done_at = utc_now() if state == FocusState.done else None
      focus.settled = state if state in (FocusState.moved, FocusState.dropped) else None
      if state == FocusState.moved:
        await self._move(session, focus)
    await session.flush()
    return _shown(focus)

  async def _move(self, session: AsyncSession, focus: DailyFocus) -> None:
    """Its task goes along when it was due, and the next day starts with it unless something is chosen for that day already."""
    tomorrow = focus.day + timedelta(days=1)
    task = focus.task
    if task and task.status in OPEN_TASK_STATUSES and task.due_date and task.due_date <= focus.day:
      focus.taken = await take_step(session, task, StepKind.move, tomorrow)
    if await DailyFocusRepository.from_session(session).for_day(focus.user_id, tomorrow) is None:
      session.add(
        DailyFocus(user_id=focus.user_id, day=tomorrow, title=focus.title, why=focus.why, task=task, url=focus.url, asks=focus.asks),
      )

  async def _take_back(self, session: AsyncSession, focus: DailyFocus) -> None:
    if focus.task and focus.taken:
      await put_back(session, focus.task, focus.taken)
    focus.taken = None
    copy = await DailyFocusRepository.from_session(session).for_day(focus.user_id, focus.day + timedelta(days=1))
    if copy and copy.title == focus.title and _state(copy) == FocusState.open:
      await session.delete(copy)


focus_service = FocusService()
