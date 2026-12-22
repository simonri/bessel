from datetime import timedelta
from uuid import UUID

from api.common.utils import utc_now
from api.exceptions import ConflictError, ResourceNotFound, ValidationError
from api.models.prepared_work import PreparedWork, WorkStatus
from api.models.task import Task
from api.models.user import User
from api.postgres import AsyncSession
from api.prepared.repository import OPEN, PreparedWorkRepository
from api.prepared.schemas import ApprovedWork, NewWork, PreparedWorkResponse, PreparedWorkSchema, ReviewedWork, WorkDecision
from api.tasks.repository import TaskRepository
from api.tasks.schemas import MAX_DESCRIPTION, OPEN_TASK_STATUSES, TaskCreate
from api.tasks.service import task_service

# More than this waiting is one more pile to get through.
OPEN_MAX = 4


def _reviewed(work: PreparedWork) -> ReviewedWork:
  return ReviewedWork(
    id=work.id,
    status=work.status,
    title=work.title,
    next_step=work.next_step,
    result=work.result if work.status in OPEN else None,
    task_id=work.task_id,
    note=work.note,
    created_at=work.created_at,
    decided_at=work.decided_at,
  )


class PreparedWorkService:
  async def waiting(self, session: AsyncSession, user: User) -> PreparedWorkResponse:
    works = await PreparedWorkRepository.from_session(session).open(user.id)
    return PreparedWorkResponse(
      ready=[PreparedWorkSchema.model_validate(work, from_attributes=True) for work in works if work.status == WorkStatus.ready],
      being_redone=sum(work.status == WorkStatus.changes for work in works),
    )

  async def reviewed(self, session: AsyncSession, user: User, days: int) -> list[ReviewedWork]:
    return [_reviewed(work) for work in await PreparedWorkRepository.from_session(session).since(user.id, utc_now() - timedelta(days=days))]

  async def leave(self, session: AsyncSession, user: User, item: NewWork) -> ReviewedWork:
    """Puts finished work on Today, or a new version of it in the old one's place."""
    if item.task_id:
      await TaskRepository.from_session(session).get_owned_or_404(item.task_id, user.id, not_found_message=f"No task {item.task_id}")
    fields = item.model_dump(exclude={"work_id"})
    if item.work_id:
      work = await self._open(session, user, item.work_id)
      for key, value in fields.items():
        setattr(work, key, value)
      work.status, work.note, work.decided_at = WorkStatus.ready, None, None
    else:
      waiting = len(await PreparedWorkRepository.from_session(session).open(user.id))
      if waiting >= OPEN_MAX:
        raise ValidationError(f"{waiting} things already wait for the user and {OPEN_MAX} is the most, so this wasn't added")
      work = PreparedWork(user_id=user.id, status=WorkStatus.ready, **fields)
      session.add(work)
    await session.flush()
    return _reviewed(work)

  async def _find(self, session: AsyncSession, user: User, work_id: UUID) -> PreparedWork:
    work = await PreparedWorkRepository.from_session(session).locked(work_id, user.id)
    if work is None:
      raise ResourceNotFound("Prepared work not found")
    return work

  async def _open(self, session: AsyncSession, user: User, work_id: UUID) -> PreparedWork:
    work = await self._find(session, user, work_id)
    if work.status not in OPEN:
      raise ConflictError(f"This is already {work.status.value}")
    return work

  async def decide(self, session: AsyncSession, user: User, work_id: UUID, decision: WorkDecision) -> None:
    work = await self._find(session, user, work_id)
    if work.status == WorkStatus.approved:
      raise ConflictError("This is already in your tasks")
    work.status = decision.status
    work.note = (decision.note or "").strip() or None
    work.decided_at = None if decision.status == WorkStatus.ready else utc_now()
    await session.flush()

  async def approve(self, session: AsyncSession, user: User, work_id: UUID) -> ApprovedWork:
    """The user takes it from here: the result goes into the task it was for, or a new one."""
    work = await self._open(session, user, work_id)
    task = await self._task_with_room(session, user, work)
    created = task is None
    if task is None:
      task = await task_service.create(session, user.id, TaskCreate(title=work.next_step, description=work.result))
    else:
      await task_service.update(session, task, {"description": self._added(task, work)})
    work.status, work.task_id, work.decided_at = WorkStatus.approved, task.id, utc_now()
    await session.flush()
    return ApprovedWork(task_id=task.id, task_title=task.title, created=created)

  def _added(self, task: Task, work: PreparedWork) -> str:
    return f"{task.description.rstrip()}\n\n{work.result}" if (task.description or "").strip() else work.result

  async def _task_with_room(self, session: AsyncSession, user: User, work: PreparedWork) -> Task | None:
    """The task it was for, unless that is finished, gone or already full of notes."""
    if work.task_id is None:
      return None
    task = await TaskRepository.from_session(session).get_by_id(work.task_id)
    if task is None or task.user_id != user.id or task.deleted_at or task.status not in OPEN_TASK_STATUSES or len(self._added(task, work)) > MAX_DESCRIPTION:
      return None
    return task


prepared_work_service = PreparedWorkService()
