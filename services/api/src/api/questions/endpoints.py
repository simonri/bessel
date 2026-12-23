from uuid import UUID

from fastapi import APIRouter

from api.postgres import DBSession
from api.questions.schemas import Answer, QuestionsResponse
from api.questions.service import question_service
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/questions", tags=["questions"])


@router.get("", summary="List Open Questions", response_model=QuestionsResponse)
async def list_open_questions(session: DBSession, current_user: CurrentDBUser) -> QuestionsResponse:
  """What assistants are waiting to hear from the user, the oldest first."""
  return QuestionsResponse(questions=await question_service.open(session, current_user))


@router.post("/{question_id}/answer", summary="Answer Question", status_code=204)
async def answer_question(question_id: UUID, answer: Answer, session: DBSession, current_user: CurrentDBUser) -> None:
  await question_service.answer(session, current_user, question_id, answer)


@router.post("/{question_id}/reopen", summary="Reopen Question", status_code=204)
async def reopen_question(question_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  """Take back an answer and what it did to a task."""
  await question_service.reopen(session, current_user, question_id)


@router.post("/{question_id}/skip", summary="Skip Question", status_code=204)
async def skip_question(question_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  """Leave it unanswered; it isn't asked again."""
  await question_service.skip(session, current_user, question_id)
