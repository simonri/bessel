from typing import Any
from uuid import UUID

from api.common.repository.base import without_required_nulls
from api.common.utils import utc_now
from api.exceptions import ValidationError
from api.mcp.dates import today_for
from api.models.project import Project
from api.models.task import Assignee, Task
from api.models.user import User
from api.postgres import AsyncSession
from api.prepared.repository import PreparedWorkRepository
from api.projects.repository import ProjectRepository
from api.tasks.assignment import assignment_service, has_claude
from api.tasks.attachment_storage import delete_attachment_file
from api.tasks.recurrence import compute_next_due_date
from api.tasks.repository import TaskRepository
from api.tasks.schemas import TaskCreate


def _title(title: str) -> str:
  title = title.strip()
  if not title:
    raise ValidationError("A task needs a title.", status_code=422)
  return title


class TaskService:
  async def resolve_project(self, session: AsyncSession, name: str | None, user_id: UUID) -> Project | None:
    """The user's project called `name`, created if it doesn't exist yet."""
    if name is None:
      return None
    repo = ProjectRepository.from_session(session)
    project = await repo.get_by_name(name, user_id=user_id)
    if project is None:
      project = await repo.create(Project(name=name, user_id=user_id), flush=True)
    return project

  async def create(self, session: AsyncSession, user_id: UUID, body: TaskCreate) -> Task:
    repo = TaskRepository.from_session(session)
    task_data = body.model_dump()
    task_data["title"] = _title(task_data["title"])
    project = await self.resolve_project(session, task_data.pop("project", None), user_id)
    task_data["project_id"] = project.id if project else None
    task_data["user_id"] = user_id
    if task_data.get("position") is None:
      max_pos = await repo.get_max_position(user_id)
      task_data["position"] = (max_pos or 0) + 1000
    if task_data["assignee"] == Assignee.claude:
      task_data["assigned_at"] = utc_now()
    task = Task(**task_data)
    task.project_obj = project
    # A freshly constructed (never queried) object's relationships are
    # "unloaded" rather than known-empty — reading .attachments later would
    # otherwise trigger a synchronous lazy-load, which errors under asyncio.
    task.attachments = []
    await repo.create(task, flush=True)
    return task

  async def update(self, session: AsyncSession, task: Task, changes: dict[str, Any]) -> Task:
    """Applies `changes` (TaskUpdate fields that were set) to `task`."""
    changes = without_required_nulls(Task, changes)
    status = changes.pop("status", None)
    assignee = changes.pop("assignee", None)
    if changes.get("title") is not None:
      changes["title"] = _title(changes["title"])
    if "project" in changes:
      project = await self.resolve_project(session, changes.pop("project"), task.user_id)
      changes["project_id"] = project.id if project else None
      task.project_obj = project
    if changes:
      await TaskRepository.from_session(session).update(task, update_dict=changes, flush=True)
    if assignee is not None:
      await assignment_service.assign(session, task, assignee)
    if status is not None:
      await self.set_status(session, task, status)
    return task

  async def set_status(self, session: AsyncSession, task: Task, status: str) -> None:
    """Moves `task` to `status`, into and out of done the way completing and reopening do."""
    if status == task.status:
      return
    if status == "done":
      await self.complete(session, task)
      return
    if status == "cancelled" and has_claude(task):
      await assignment_service.drop_result(session, task)
    if task.status == "done":
      await self.reopen(session, task, status)
      return
    await TaskRepository.from_session(session).update(task, update_dict={"status": status}, flush=True)

  async def reopen(self, session: AsyncSession, task: Task, status: str = "todo") -> None:
    # Claude's part is in the notes already, so what is left is the user's.
    if task.assignee == Assignee.claude and await PreparedWorkRepository.from_session(session).was_approved_for(task):
      await assignment_service.assign(session, task, Assignee.me)
    await TaskRepository.from_session(session).update(task, update_dict={"status": status, "completed_at": None}, flush=True)

  async def complete(self, session: AsyncSession, task: Task) -> Task | None:
    """Marks `task` done and returns the next occurrence it spawned, for a recurring task."""
    repo = TaskRepository.from_session(session)
    # Idempotency: a duplicate complete (double click, client retry) must not
    # re-stamp completed_at or spawn another recurring instance.
    if task.status == "done":
      return None
    # The next occurrence starts from the notes as they were, without this one's result.
    notes = task.description
    if has_claude(task):
      await assignment_service.keep_result(session, task)
    await repo.update(task, update_dict={"status": "done", "completed_at": utc_now()}, flush=True)
    if not (task.is_recurring and task.rrule_frequency):
      return None
    day_of_month = task.rrule_day_of_month
    if day_of_month is None and task.rrule_frequency == "monthly" and task.due_date is not None:
      # Pinned so a routine on the 31st comes back to it after February, instead of drifting to the 28th.
      day_of_month = task.due_date.day
    user = await session.get_one(User, task.user_id)
    next_due = compute_next_due_date(
      current_due=task.due_date,
      frequency=task.rrule_frequency,
      interval=task.rrule_interval or 1,
      day_of_week=task.rrule_day_of_week,
      day_of_month=day_of_month,
      today=today_for(user),
    )
    max_pos = await repo.get_max_position(task.user_id)
    next_task = Task(
      title=task.title,
      description=notes,
      status="todo",
      priority=task.priority,
      due_date=next_due,
      project_id=task.project_id,
      position=(max_pos or 0) + 1000,
      is_recurring=True,
      rrule_frequency=task.rrule_frequency,
      rrule_interval=task.rrule_interval,
      rrule_day_of_week=task.rrule_day_of_week,
      rrule_day_of_month=day_of_month,
      parent_task_id=task.id,
      assignee=task.assignee,
      assigned_at=utc_now() if task.assignee == Assignee.claude else None,
      user_id=task.user_id,
    )
    next_task.project_obj = task.project_obj
    next_task.attachments = []
    await repo.create(next_task, flush=True)
    return next_task

  async def undo_complete(self, session: AsyncSession, task: Task) -> Task:
    """Reopens `task` and removes the next occurrence completing it spawned, so
    an undo can't leave a routine both reopened and repeated."""
    repo = TaskRepository.from_session(session)
    # Idempotency: undoing twice must not delete an occurrence spawned later.
    if task.status != "done":
      return task
    for occurrence in await repo.list_open_occurrences_spawned_by(task):
      attachment_ids = [attachment.id for attachment in occurrence.attachments]
      await repo.delete(occurrence)
      for attachment_id in attachment_ids:
        await delete_attachment_file(attachment_id)
    await self.reopen(session, task)
    return task


task_service = TaskService()
