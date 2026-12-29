from collections.abc import Sequence
from datetime import date, datetime
from uuid import UUID

from sqlalchemy import Select, func, nulls_last, or_, select, update

from api.common.repository.base import RepositoryBase, RepositoryIDMixin
from api.models.project import Project
from api.models.task import Assignee, Task
from api.models.task_attachment import TaskAttachment
from api.tasks.schemas import OPEN_TASK_STATUSES, TaskStatus


class TaskRepository(RepositoryBase[Task], RepositoryIDMixin[Task, UUID]):
  model = Task

  def get_filtered_statement(
    self,
    user_id: UUID,
    *,
    statuses: Sequence[str] | None = None,
    priority: int | None = None,
    project: str | None = None,
    project_id: UUID | None = None,
    min_priority: int | None = None,
    due_from: date | None = None,
    due_to: date | None = None,
    has_due_date: bool | None = None,
    is_recurring: bool | None = None,
    completed_after: datetime | None = None,
    completed_before: datetime | None = None,
    search: str | None = None,
    assignee: Assignee | None = None,
  ) -> Select[Task]:
    statement = self.get_base_statement().where(Task.user_id == user_id)
    if statuses is not None:
      statement = statement.where(Task.status.in_(statuses))
    if priority is not None:
      statement = statement.where(Task.priority == priority)
    if project is not None:
      project_ids = select(Project.id).where(Project.user_id == user_id, Project.name == project, Project.deleted_at.is_(None))
      statement = statement.where(Task.project_id.in_(project_ids))
    if project_id is not None:
      statement = statement.where(Task.project_id == project_id)
    if min_priority is not None:
      statement = statement.where(Task.priority >= min_priority)
    if due_from is not None:
      statement = statement.where(Task.due_date >= due_from)
    if due_to is not None:
      statement = statement.where(Task.due_date <= due_to)
    if has_due_date is not None:
      statement = statement.where(Task.due_date.is_not(None) if has_due_date else Task.due_date.is_(None))
    if is_recurring is not None:
      statement = statement.where(Task.is_recurring == is_recurring)
    if completed_after is not None:
      statement = statement.where(Task.completed_at >= completed_after)
    if completed_before is not None:
      statement = statement.where(Task.completed_at < completed_before)
    if assignee is not None:
      statement = statement.where(Task.assignee == assignee)
    if search:
      statement = statement.where(Task.title.icontains(search, autoescape=True) | Task.description.icontains(search, autoescape=True))
    return statement

  async def get_max_position(self, user_id: UUID) -> float | None:
    result = await self.session.execute(select(func.max(Task.position)).where(Task.user_id == user_id))
    return result.scalar()

  async def list_by_ids_for_user(self, task_ids: Sequence[UUID], user_id: UUID) -> Sequence[Task]:
    return await self.get_all(self.get_base_statement().where(Task.id.in_(task_ids)).where(Task.user_id == user_id))

  async def list_open_occurrences_spawned_by(self, task: Task) -> Sequence[Task]:
    """The still-open next occurrences that completing `task` created."""
    return await self.get_all(
      self.get_base_statement().where(Task.parent_task_id == task.id).where(Task.user_id == task.user_id).where(Task.status.in_(OPEN_TASK_STATUSES))
    )

  def _claude_has(self) -> Select[Task]:
    return self.get_base_statement().where(Task.assignee == Assignee.claude, Task.status.in_((TaskStatus.todo, TaskStatus.in_progress)))

  async def claude_queue(self, user_id: UUID, today: date, *, lock: bool = False) -> Sequence[Task]:
    """What Claude can start on, in order: what was begun, then by last day. A routine waits for its day."""
    statement = (
      self._claude_has()
      .where(Task.user_id == user_id, or_(Task.is_recurring.is_(False), Task.due_date.is_(None), Task.due_date <= today))
      .order_by((Task.status == TaskStatus.in_progress).desc(), nulls_last(Task.due_date.asc()), Task.priority.desc(), Task.assigned_at, Task.id)
    )
    return await self.get_all(statement.with_for_update() if lock else statement)

  async def claude_unfinished(self) -> Sequence[Task]:
    """Every user's tasks that Claude has and left no result for."""
    return await self.get_all(self._claude_has().order_by(Task.id).with_for_update())

  async def returned(self, user_id: UUID) -> Sequence[Task]:
    """Given back by Claude and not dealt with since."""
    statement = self.get_filtered_statement(user_id, statuses=OPEN_TASK_STATUSES, assignee=Assignee.me).where(Task.returned_reason.is_not(None))
    return await self.get_all(statement.order_by(nulls_last(Task.due_date.asc()), Task.id))

  async def search(self, user_id: UUID, query: str, *, limit: int) -> Sequence[Task]:
    """Tasks whose title or notes contain `query`, open ones first, newest first."""
    statement = self.get_filtered_statement(user_id, search=query).order_by(Task.status.in_(OPEN_TASK_STATUSES).desc(), Task.created_at.desc()).limit(limit)
    return await self.get_all(statement)

  async def detach_from_project(self, project_id: UUID, user_id: UUID) -> None:
    await self.session.execute(update(Task).where(Task.project_id == project_id).where(Task.user_id == user_id).values(project_id=None))

  async def open_counts_by_project(self, user_id: UUID) -> dict[UUID | None, int]:
    """Open (todo or in progress) tasks per project id; `None` counts tasks without a project."""
    result = await self.session.execute(
      select(Task.project_id, func.count()).where(Task.user_id == user_id, Task.status.in_(OPEN_TASK_STATUSES)).group_by(Task.project_id)
    )
    return dict(result.all())

  async def find_recent_open_by_title(self, user_id: UUID, title: str, project_id: UUID | None, since: datetime) -> Task | None:
    """An open task with this title (any case) in this project, created since `since`."""
    statement = self.get_base_statement().where(
      Task.user_id == user_id,
      func.lower(Task.title) == title.lower(),
      Task.project_id.is_(None) if project_id is None else Task.project_id == project_id,
      Task.status.in_(OPEN_TASK_STATUSES),
      Task.created_at >= since,
    )
    return await self.get_one_or_none(statement.limit(1))


class TaskAttachmentRepository(RepositoryBase[TaskAttachment], RepositoryIDMixin[TaskAttachment, UUID]):
  model = TaskAttachment

  async def total_bytes_for_user(self, user_id: UUID) -> int:
    statement = select(func.coalesce(func.sum(TaskAttachment.size_bytes), 0)).join(Task, Task.id == TaskAttachment.task_id).where(Task.user_id == user_id)
    result = await self.session.execute(statement)
    return int(result.scalar_one())
