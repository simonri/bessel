from collections.abc import Sequence
from datetime import timedelta
from uuid import UUID

from api.common.utils import utc_now
from api.exceptions import ConflictError, ResourceNotFound, ValidationError
from api.mcp.dates import today_for
from api.models.prepared_work import PreparedWork, WorkStatus
from api.models.task import Assignee, Task
from api.models.user import User
from api.postgres import AsyncSession
from api.prepared.repository import OPEN, PreparedWorkRepository
from api.prepared.schemas import ApprovedWork, NewWork, PreparedWorkResponse, PreparedWorkSchema, ReturnedTask, ReviewedWork, WorkDecision
from api.tasks.assignment import assignment_service, has_claude, with_result
from api.tasks.repository import TaskRepository
from api.tasks.schemas import OPEN_TASK_STATUSES, TaskCreate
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
  async def _tasks(self, session: AsyncSession, user: User, works: Sequence[PreparedWork]) -> dict[UUID, Task]:
    ids = {work.task_id for work in works if work.task_id}
    return {task.id: task for task in await TaskRepository.from_session(session).list_by_ids_for_user(list(ids), user.id)} if ids else {}

  async def _task_of(self, session: AsyncSession, user: User, work: PreparedWork) -> Task | None:
    return next(iter((await self._tasks(session, user, [work])).values()), None)

  async def waiting(self, session: AsyncSession, user: User) -> PreparedWorkResponse:
    works = await PreparedWorkRepository.from_session(session).open(user.id)
    tasks = await self._tasks(session, user, works)
    repository = TaskRepository.from_session(session)

    def task_of(work: PreparedWork) -> Task | None:
      return tasks.get(work.task_id) if work.task_id else None

    def shown(work: PreparedWork) -> PreparedWorkSchema:
      task = task_of(work)
      return PreparedWorkSchema.model_validate(work, from_attributes=True).model_copy(
        update={"task_title": task.title if task else None, "assigned": has_claude(task)}
      )

    return PreparedWorkResponse(
      ready=[shown(work) for work in works if work.status == WorkStatus.ready],
      being_redone=sum(work.status == WorkStatus.changes and not has_claude(task_of(work)) for work in works),
      returned=[ReturnedTask(task_id=task.id, title=task.title, reason=task.returned_reason or "") for task in await repository.returned(user.id)],
      waiting_for_claude=len(await repository.claude_queue(user.id, today_for(user))),
    )

  async def reviewed(self, session: AsyncSession, user: User, days: int) -> list[ReviewedWork]:
    return [_reviewed(work) for work in await PreparedWorkRepository.from_session(session).since(user.id, utc_now() - timedelta(days=days))]

  async def leave(self, session: AsyncSession, user: User, item: NewWork) -> ReviewedWork:
    """Puts finished work on Today, or a new version of it in the old one's place."""
    task = None
    if item.task_id:
      task = await TaskRepository.from_session(session).get_owned_or_404(item.task_id, user.id, not_found_message=f"No task {item.task_id}")
    fields = item.model_dump(exclude={"work_id"})
    work_id = item.work_id
    if has_claude(task) and work_id is None:
      work_id = next((work.id for work in await PreparedWorkRepository.from_session(session).open_for_task(task)), None)
    if work_id:
      work = await self._open(session, user, work_id)
      if task is None and (task := await self._task_of(session, user, work)):
        fields["task_id"] = task.id
      for key, value in fields.items():
        setattr(work, key, value)
      work.status, work.note, work.decided_at = WorkStatus.ready, None, None
    else:
      # What the user asked for always gets through, and takes no room from the rest.
      works = await PreparedWorkRepository.from_session(session).open(user.id)
      tasks = await self._tasks(session, user, works)
      waiting = sum(not has_claude(tasks.get(work.task_id) if work.task_id else None) for work in works)
      if waiting >= OPEN_MAX and not has_claude(task):
        raise ValidationError(f"{waiting} things already wait for the user and {OPEN_MAX} is the most, so this wasn't added")
      work = PreparedWork(user_id=user.id, status=WorkStatus.ready, **fields)
      session.add(work)
    await session.flush()
    if task and has_claude(task):
      await assignment_service.finished(session, task)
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
    task = await self._task_of(session, user, work)
    if task and has_claude(task):
      match decision.status:
        case WorkStatus.ready:
          await assignment_service.finished(session, task)
        case WorkStatus.changes:
          await assignment_service.redo(session, task)
        case WorkStatus.discarded:
          await assignment_service.assign(session, task, Assignee.me)

  async def approve(self, session: AsyncSession, user: User, work_id: UUID, *, done: bool = False) -> ApprovedWork:
    """The result goes into the task it was for, or a new one. The user takes it from here, unless that was all of it."""
    work = await self._open(session, user, work_id)
    given = await self._task_of(session, user, work)
    if done:
      if given is None or not has_claude(given):
        raise ValidationError("Only a task Claude was given can be ticked off from here")
      await task_service.complete(session, given)
      return ApprovedWork(task_id=given.id, task_title=given.title, created=False)
    task = await self._task_with_room(session, user, work)
    created = task is None
    if task is None:
      task = await task_service.create(session, user.id, TaskCreate(title=work.next_step, description=work.result))
    else:
      await task_service.update(session, task, {"description": with_result(task, work)})
    work.status, work.task_id, work.decided_at = WorkStatus.approved, task.id, utc_now()
    await session.flush()
    if given and has_claude(given):
      await assignment_service.assign(session, given, Assignee.me)
    return ApprovedWork(task_id=task.id, task_title=task.title, created=created)

  async def _task_with_room(self, session: AsyncSession, user: User, work: PreparedWork) -> Task | None:
    """The task it was for, unless that is finished, gone or already full of notes."""
    if work.task_id is None:
      return None
    task = await TaskRepository.from_session(session).get_by_id(work.task_id)
    if task is None or task.user_id != user.id or task.deleted_at or task.status not in OPEN_TASK_STATUSES or with_result(task, work) is None:
      return None
    return task


prepared_work_service = PreparedWorkService()
