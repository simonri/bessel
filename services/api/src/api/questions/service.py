from collections.abc import Sequence
from datetime import date, timedelta
from typing import Any
from uuid import UUID

from api.common.utils import utc_now
from api.exceptions import ConflictError, ValidationError
from api.mcp.dates import parse_day, today_for
from api.models.question import Question, StepKind
from api.models.task import Task
from api.models.user import User
from api.postgres import AsyncSession
from api.questions.repository import QuestionRepository
from api.questions.schemas import Answer, AnsweredQuestion, NewQuestion, QuestionSchema, StepSchema
from api.tasks.repository import TaskRepository
from api.tasks.schemas import OPEN_TASK_STATUSES
from api.tasks.service import task_service

# More than this waiting is a chore, not a question.
OPEN_MAX = 10
# The same words aren't asked again for this long, whatever became of them.
ASKED_AGAIN_AFTER = timedelta(days=60)


def _same(text: str) -> str:
  return " ".join(text.casefold().split()).rstrip("?.! ")


type Tasks = dict[UUID, Task]


def _step(step: dict[str, Any], tasks: Tasks) -> StepSchema | None:
  task = tasks.get(UUID(step["task_id"]))
  return StepSchema(option=step["option"], task_id=task.id, task_title=task.title, do=step["do"], day=step["day"]) if task else None


def _possible(question: Question, tasks: Tasks, today: date) -> list[StepSchema]:
  """The steps a click would still take: the task is open, and the day hasn't passed."""
  steps = [step for stored in question.steps if (step := _step(stored, tasks))]
  return [step for step in steps if tasks[step.task_id].status in OPEN_TASK_STATUSES and (step.day is None or step.day >= today)]


def shown(question: Question, tasks: Tasks, today: date) -> QuestionSchema:
  return QuestionSchema(
    id=question.id,
    kind=question.kind,
    text=question.text,
    why=question.why,
    options=question.options,
    multiple=question.multiple,
    asked_at=question.created_at,
    steps=_possible(question, tasks, today),
  )


def answered(question: Question, tasks: Tasks, today: date) -> AnsweredQuestion:
  return AnsweredQuestion(
    **shown(question, tasks, today).model_dump(),
    taken=_step(question.taken, tasks) if question.taken else None,
    chosen=question.chosen,
    note=question.note,
    answered_at=question.answered_at,
    skipped_at=question.skipped_at,
  )


class QuestionService:
  async def _tasks(self, session: AsyncSession, user: User, questions: Sequence[Question]) -> Tasks:
    ids = {UUID(step["task_id"]) for question in questions for step in question.steps}
    return {task.id: task for task in await TaskRepository.from_session(session).list_by_ids_for_user(list(ids), user.id)} if ids else {}

  async def _checked_steps(self, session: AsyncSession, user: User, item: NewQuestion) -> list[dict[str, Any]]:
    if item.steps and item.multiple:
      raise ValidationError("Only a question with one answer can have steps")
    options = [step.option for step in item.steps]
    if len(set(options)) != len(options) or not set(options) <= set(item.options):
      raise ValidationError("Each step belongs to one of the options, and an option has at most one")
    steps = []
    for step in item.steps:
      if (step.do == StepKind.move) != (step.day is not None):
        raise ValidationError("`day` goes with move, and only with move")
      day = parse_day(step.day, today_for(user)) if step.day else None
      if day and day < today_for(user):
        raise ValidationError(f"{day} has already passed")
      task = await TaskRepository.from_session(session).get_owned_or_404(step.task_id, user.id, not_found_message="Task not found")
      if task.status not in OPEN_TASK_STATUSES:
        raise ValidationError(f"{task.title!r} is already closed")
      steps.append({"option": step.option, "task_id": str(task.id), "do": step.do, "day": day.isoformat() if day else None})
    return steps

  async def ask(self, session: AsyncSession, user: User, items: Sequence[NewQuestion]) -> tuple[list[QuestionSchema], list[str]]:
    """Asks what isn't already asked. Returns what was added, and the texts left out."""
    repository = QuestionRepository.from_session(session)
    asked = {_same(question.text) for question in await repository.since(user.id, utc_now() - ASKED_AGAIN_AFTER)}
    waiting = len(await repository.open(user.id))
    new, left_out = [], []
    for item in items:
      if _same(item.text) in asked:
        left_out.append(item.text)
        continue
      asked.add(_same(item.text))
      new.append(item)
    if new and waiting + len(new) > OPEN_MAX:
      raise ValidationError(f"{waiting} questions are already waiting for an answer and {OPEN_MAX} is the most, so none of these were asked")
    added = []
    for item in new:
      question = Question(
        user_id=user.id,
        kind=item.kind,
        text=item.text.strip(),
        why=(item.why or "").strip() or None,
        options=list(dict.fromkeys(item.options)),
        multiple=item.multiple,
        steps=await self._checked_steps(session, user, item),
      )
      session.add(question)
      await session.flush()
      added.append(shown(question, await self._tasks(session, user, [question]), today_for(user)))
    return added, left_out

  async def open(self, session: AsyncSession, user: User) -> list[QuestionSchema]:
    questions = await QuestionRepository.from_session(session).open(user.id)
    tasks = await self._tasks(session, user, questions)
    return [shown(question, tasks, today_for(user)) for question in questions]

  async def answers(self, session: AsyncSession, user: User, days: int) -> list[AnsweredQuestion]:
    questions = await QuestionRepository.from_session(session).since(user.id, utc_now() - timedelta(days=days))
    tasks = await self._tasks(session, user, questions)
    return [answered(question, tasks, today_for(user)) for question in questions]

  async def _waiting(self, session: AsyncSession, user: User, question_id: UUID) -> Question:
    question = await QuestionRepository.from_session(session).get_owned_or_404(question_id, user.id, not_found_message="Question not found")
    if question.answered_at or question.skipped_at:
      raise ConflictError("This question is already answered")
    return question

  async def answer(self, session: AsyncSession, user: User, question_id: UUID, answer: Answer) -> None:
    question = await self._waiting(session, user, question_id)
    note = (answer.note or "").strip() or None
    chosen = [option for option in question.options if option in answer.chosen]
    if len(chosen) != len(set(answer.chosen)):
      raise ValidationError("That isn't one of the answers")
    if len(chosen) > 1 and not question.multiple:
      raise ValidationError("Only one answer can be chosen")
    if not chosen and note is None:
      raise ValidationError("Choose an answer or write one")
    question.chosen, question.note, question.answered_at = chosen, note, utc_now()
    # Their own words win over the option, and may say something else.
    if note is None:
      await self._take_step(session, user, question)
    await session.flush()

  async def _take_step(self, session: AsyncSession, user: User, question: Question) -> None:
    tasks = await self._tasks(session, user, [question])
    step = next((step for step in _possible(question, tasks, today_for(user)) if step.option in (question.chosen or [])), None)
    if step is None:
      return
    task = tasks[step.task_id]
    question.taken = {
      **step.model_dump(mode="json", exclude={"task_title"}),
      "day_before": task.due_date.isoformat() if task.due_date else None,
      "status_before": task.status,
    }
    match step.do:
      case StepKind.move:
        await task_service.update(session, task, {"due_date": step.day})
      case StepKind.done:
        await task_service.complete(session, task)
      case StepKind.drop:
        await task_service.set_status(session, task, "cancelled")

  async def reopen(self, session: AsyncSession, user: User, question_id: UUID) -> None:
    """Asks again, and puts the task back unless it has changed since."""
    question = await QuestionRepository.from_session(session).get_owned_or_404(question_id, user.id, not_found_message="Question not found")
    if question.answered_at is None:
      raise ConflictError("This question isn't answered")
    if taken := question.taken:
      task = (await self._tasks(session, user, [question])).get(UUID(taken["task_id"]))
      if task:
        await self._put_back(session, task, taken)
    question.chosen = question.note = question.answered_at = question.taken = None
    await session.flush()

  async def _put_back(self, session: AsyncSession, task: Task, taken: dict[str, Any]) -> None:
    match taken["do"]:
      case StepKind.move if task.due_date == date.fromisoformat(taken["day"]):
        before = taken["day_before"]
        await task_service.update(session, task, {"due_date": date.fromisoformat(before) if before else None})
      case StepKind.done if task.status == "done":
        await task_service.undo_complete(session, task)
        await task_service.set_status(session, task, taken["status_before"])
      case StepKind.drop if task.status == "cancelled":
        await task_service.set_status(session, task, taken["status_before"])

  async def skip(self, session: AsyncSession, user: User, question_id: UUID) -> None:
    question = await self._waiting(session, user, question_id)
    question.skipped_at = utc_now()
    await session.flush()


question_service = QuestionService()
