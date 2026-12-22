from collections.abc import Sequence
from datetime import timedelta
from uuid import UUID

from api.common.utils import utc_now
from api.exceptions import ConflictError, ValidationError
from api.models.question import Question
from api.models.user import User
from api.postgres import AsyncSession
from api.questions.repository import QuestionRepository
from api.questions.schemas import Answer, AnsweredQuestion, NewQuestion, QuestionSchema

# More than this waiting is a chore, not a question.
OPEN_MAX = 10
# The same words aren't asked again for this long, whatever became of them.
ASKED_AGAIN_AFTER = timedelta(days=60)


def _same(text: str) -> str:
  return " ".join(text.casefold().split()).rstrip("?.! ")


def shown(question: Question) -> QuestionSchema:
  return QuestionSchema(
    id=question.id,
    kind=question.kind,
    text=question.text,
    why=question.why,
    options=question.options,
    multiple=question.multiple,
    asked_at=question.created_at,
  )


def answered(question: Question) -> AnsweredQuestion:
  return AnsweredQuestion(
    **shown(question).model_dump(),
    chosen=question.chosen,
    note=question.note,
    answered_at=question.answered_at,
    skipped_at=question.skipped_at,
  )


class QuestionService:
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
      )
      session.add(question)
      await session.flush()
      added.append(shown(question))
    return added, left_out

  async def open(self, session: AsyncSession, user: User) -> list[QuestionSchema]:
    return [shown(question) for question in await QuestionRepository.from_session(session).open(user.id)]

  async def answers(self, session: AsyncSession, user: User, days: int) -> list[AnsweredQuestion]:
    return [answered(q) for q in await QuestionRepository.from_session(session).since(user.id, utc_now() - timedelta(days=days))]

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
    await session.flush()

  async def skip(self, session: AsyncSession, user: User, question_id: UUID) -> None:
    question = await self._waiting(session, user, question_id)
    question.skipped_at = utc_now()
    await session.flush()


question_service = QuestionService()
