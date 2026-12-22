from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import Field, StringConstraints

from api.common.schemas import Schema
from api.models.question import QuestionKind

Option = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class NewQuestion(Schema):
  text: str = Field(min_length=1, max_length=300, description="One question, or one idea put as an invitation. Plain words, answerable in seconds.")
  why: str | None = Field(default=None, max_length=500, description="What the answer changes, or why this idea suits them.")
  options: list[Option] = Field(
    default_factory=list, max_length=6, description="2-5 answers to click. The user can always write their own; leave empty when only words will do."
  )
  multiple: bool = Field(default=False, description="Several options can be true at once.")
  kind: QuestionKind = Field(default=QuestionKind.question, description="idea: a small surprise to enjoy, easy to turn down.")


class QuestionSchema(Schema):
  id: UUID
  kind: QuestionKind
  text: str
  why: str | None
  options: list[str]
  multiple: bool
  asked_at: datetime


class QuestionsResponse(Schema):
  questions: list[QuestionSchema]


class Answer(Schema):
  chosen: list[Option] = Field(default_factory=list, max_length=6)
  note: str | None = Field(default=None, max_length=2000)


class AnsweredQuestion(QuestionSchema):
  chosen: list[str] | None = Field(description="Empty when still open, or answered in words only.")
  note: str | None = Field(description="In the user's own words; it wins over the options.")
  answered_at: datetime | None
  skipped_at: datetime | None = Field(description="They chose not to answer: don't ask it again.")
