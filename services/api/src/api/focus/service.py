from collections.abc import Sequence
from datetime import date
from uuid import UUID

from api.common.utils import utc_now
from api.focus.repository import DailyFocusRepository
from api.focus.schemas import Focus
from api.models.daily_focus import DailyFocus
from api.models.user import User
from api.postgres import AsyncSession
from api.tasks.repository import TaskRepository


def _shown(focus: DailyFocus) -> Focus:
  task = focus.task
  done = focus.done_at is not None or (task is not None and task.completed_at is not None)
  return Focus(id=focus.id, day=focus.day, title=focus.title, why=focus.why, task_id=focus.task_id, done=done)


class FocusService:
  async def get(self, session: AsyncSession, user: User, day: date) -> Focus | None:
    focus = await DailyFocusRepository.from_session(session).for_day(user.id, day)
    return _shown(focus) if focus else None

  async def history(self, session: AsyncSession, user: User, start: date, end: date) -> Sequence[Focus]:
    return [_shown(focus) for focus in await DailyFocusRepository.from_session(session).between(user.id, start, end)]

  async def choose(self, session: AsyncSession, user: User, day: date, *, title: str, why: str | None, task_id: UUID | None) -> Focus:
    """Sets the day's focus, or changes it. Another title starts it over as not done."""
    task = await TaskRepository.from_session(session).get_owned_or_404(task_id, user.id, not_found_message=f"No task {task_id}") if task_id else None
    focus = await DailyFocusRepository.from_session(session).for_day(user.id, day)
    if focus is None:
      focus = DailyFocus(user_id=user.id, day=day, title=title)
      session.add(focus)
    elif focus.title != title:
      focus.done_at = None
    focus.title, focus.why = title, why
    focus.task, focus.task_id = task, task_id
    await session.flush()
    return _shown(focus)

  async def set_done(self, session: AsyncSession, user: User, focus_id: UUID, done: bool) -> Focus:
    focus = await DailyFocusRepository.from_session(session).get_owned_or_404(focus_id, user.id, not_found_message="Focus not found")
    focus.done_at = (focus.done_at or utc_now()) if done else None
    await session.flush()
    return _shown(focus)


focus_service = FocusService()
