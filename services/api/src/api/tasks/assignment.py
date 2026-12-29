"""Tasks the user hands to Claude: whose turn it is, and what happens to the result."""

from collections.abc import Sequence
from datetime import datetime, timedelta

from api.common.utils import utc_now
from api.mcp.dates import today_for
from api.models.prepared_work import PreparedWork, WorkStatus
from api.models.task import Assignee, Task
from api.models.user import User
from api.postgres import AsyncSession
from api.prepared.repository import PreparedWorkRepository
from api.tasks.repository import TaskRepository
from api.tasks.schemas import MAX_DESCRIPTION, OPEN_TASK_STATUSES, TaskStatus

MAX_TRIES = 2
# A run that asks again within this gets the task it already has.
SAME_RUN = timedelta(hours=2)
# Long enough before the check that the night's run had the chance to do it.
HAD_THE_CHANCE = timedelta(minutes=90)
# Time left for the user to do it themselves.
DAYS_BEFORE_DUE = 2
WAITED_TOO_LONG = timedelta(days=7)


def has_claude(task: Task | None) -> bool:
  """Claude has it, whether waiting, working or done and waiting for the user."""
  return task is not None and task.assignee == Assignee.claude and task.deleted_at is None and task.status in OPEN_TASK_STATUSES


def with_result(task: Task, work: PreparedWork) -> str | None:
  """The task's notes with the result under them, or None when it doesn't fit."""
  notes = (task.description or "").rstrip()
  added = f"{notes}\n\n{work.result}" if notes else work.result
  return added if len(added) <= MAX_DESCRIPTION else None


class AssignmentService:
  async def assign(self, session: AsyncSession, task: Task, to: Assignee, *, reason: str | None = None) -> None:
    """Hands the task over. The result there is stays on Today either way."""
    before = task.assignee
    task.returned_reason = reason
    if to != before:
      task.assignee = to
      if task.status in OPEN_TASK_STATUSES:
        task.status = TaskStatus.todo
      self._restart(task)
      if to == Assignee.me:
        task.assigned_at = None
        for work in await PreparedWorkRepository.from_session(session).open_for_task(task):
          # Nobody makes the new version any more, so the old one is what there is.
          work.status = WorkStatus.ready
    await session.flush()

  def _restart(self, task: Task) -> None:
    task.assigned_at, task.taken_at, task.tries = utc_now(), None, 0

  async def hand_back(self, session: AsyncSession, task: Task, reason: str) -> None:
    await self.assign(session, task, Assignee.me, reason=reason)

  async def take_next(self, session: AsyncSession, user: User) -> tuple[Task | None, int]:
    """The task to do now, and how many wait after it. Asking again in the same run gives the same one."""
    queue = await TaskRepository.from_session(session).claude_queue(user.id, today_for(user), lock=True)
    if not queue:
      return None, 0
    task, now = queue[0], utc_now()
    if not (task.status == TaskStatus.in_progress and task.taken_at and now - task.taken_at < SAME_RUN):
      task.status, task.taken_at, task.tries = TaskStatus.in_progress, now, task.tries + 1
      await session.flush()
    return task, len(queue) - 1

  async def finished(self, session: AsyncSession, task: Task) -> None:
    """There is a result, and it is the user's turn to look."""
    task.status, task.taken_at, task.tries = TaskStatus.in_review, None, 0
    await session.flush()

  async def redo(self, session: AsyncSession, task: Task) -> None:
    task.status = TaskStatus.todo
    self._restart(task)
    await session.flush()

  async def keep_result(self, session: AsyncSession, task: Task) -> None:
    """The user ticked the task off: its result stays in the notes, or on Today when it doesn't fit there."""
    for work in await PreparedWorkRepository.from_session(session).open_for_task(task):
      if (notes := with_result(task, work)) is not None:
        task.description = notes
        work.status, work.decided_at = WorkStatus.approved, utc_now()
    await session.flush()

  async def drop_result(self, session: AsyncSession, task: Task) -> None:
    for work in await PreparedWorkRepository.from_session(session).open_for_task(task):
      work.status, work.decided_at = WorkStatus.discarded, utc_now()
    await session.flush()

  async def hand_back_unfinished(self, session: AsyncSession, now: datetime) -> Sequence[Task]:
    """Gives back what Claude didn't manage, while there is still time to do it."""
    returned = []
    for task in await TaskRepository.from_session(session).claude_unfinished():
      user = await session.get_one(User, task.user_id)
      if reason := self._why_give_up(task, user, now):
        await self.hand_back(session, task, reason)
        returned.append(task)
    return returned

  def _why_give_up(self, task: Task, user: User, now: datetime) -> str | None:
    if task.assigned_at and now - task.assigned_at < HAD_THE_CHANCE:
      return None
    if task.tries >= MAX_TRIES:
      return "Claude started on this twice without getting it done."
    last_day = today_for(user) + timedelta(days=0 if task.is_recurring else DAYS_BEFORE_DUE)
    if task.due_date and task.due_date <= last_day:
      return "Claude didn't get this done, and its day is close."
    if task.assigned_at and now - task.assigned_at >= WAITED_TOO_LONG and not task.is_recurring:
      return "Claude hasn't got to this in a week."
    return None


assignment_service = AssignmentService()
