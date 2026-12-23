from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read, write
from api.questions.schemas import AnsweredQuestion, NewQuestion, QuestionSchema
from api.questions.service import question_service


class Asked(Schema):
  asked: list[QuestionSchema]
  already_asked: list[str] = Field(description="Left out: asked in the last 60 days.")


class Answers(Schema):
  questions: list[AnsweredQuestion] = Field(description="The latest first, those still open included.")


async def ask_questions(ctx: Context, questions: Annotated[list[NewQuestion], Field(min_length=1, max_length=10)]) -> Asked:
  """Ask the user something, or suggest something for fun, to click on in Bessel when it suits them. Use it when nobody is
  there to answer now, such as in a scheduled run; in a conversation, just ask. Only what memory doesn't hold and whose
  answer changes something. When an answer means a task should move, be ticked off or be dropped, say so in `steps`:
  the click then does it at once. Read the answers later with get_answers."""
  async with user_session(ctx) as (session, user):
    asked, already = await question_service.ask(session, user, questions)
  return Asked(asked=asked, already_asked=already)


async def get_answers(ctx: Context, days: Annotated[int, Field(ge=1, le=90, description="How many days back.")] = 7) -> Answers:
  """What the user answered, skipped or hasn't got to. Store what an answer tells with remember, save_events or
  revise_memory, as said by the user."""
  async with user_session(ctx) as (session, user):
    return Answers(questions=await question_service.answers(session, user, days))


TOOLS: list[ToolSpec] = [
  read(get_answers, "Answers"),
  write(ask_questions, "Ask questions"),
]
