from datetime import date, datetime
from typing import Annotated
from uuid import UUID

from pydantic import Field, StringConstraints

from api.common.schemas import Schema
from api.models.question import QuestionKind, StepKind

Option = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class NewStep(Schema):
  option: Option = Field(description="The option it belongs to, word for word.")
  task_id: UUID
  do: StepKind = Field(description="move: give it the date in `day`. done: tick it off. drop: cancel it.")
  day: str | None = Field(default=None, description="For move: YYYY-MM-DD, or a relative day such as 'next week'.")


class NewQuestion(Schema):
  text: str = Field(min_length=1, max_length=300, description="One question, or one idea put as an invitation. Plain words, answerable in seconds.")
  why: str | None = Field(default=None, max_length=500, description="What the answer changes, or why this idea suits them.")
  options: list[Option] = Field(
    default_factory=list, max_length=6, description="2-5 answers to click. The user can always write their own; leave empty when only words will do."
  )
  multiple: bool = Field(default=False, description="Several options can be true at once.")
  steps: list[NewStep] = Field(
    default_factory=list,
    max_length=6,
    description="What a click does at once to a task, at most one per option. The user sees it beside the option and can undo it. Not with `multiple`.",
  )
  kind: QuestionKind = Field(default=QuestionKind.question, description="idea: a small surprise to enjoy, easy to turn down.")


class StepSchema(Schema):
  option: str
  task_id: UUID
  task_title: str
  do: StepKind
  day: date | None


class QuestionSchema(Schema):
  id: UUID
  kind: QuestionKind
  text: str
  why: str | None
  options: list[str]
  multiple: bool
  asked_at: datetime
  steps: list[StepSchema] = Field(default_factory=list, description="What a click on an option does to a task. An option without one is only an answer.")


class QuestionsResponse(Schema):
  questions: list[QuestionSchema]


class Answer(Schema):
  chosen: list[Option] = Field(default_factory=list, max_length=6)
  note: str | None = Field(default=None, max_length=2000)


class AnsweredQuestion(QuestionSchema):
  chosen: list[str] | None = Field(description="Empty when still open, or answered in words only.")
  note: str | None = Field(description="In the user's own words; it wins over the options.")
  answered_at: datetime | None
  taken: StepSchema | None = Field(default=None, description="What the answer already did to a task: don't do it again.")
  skipped_at: datetime | None = Field(description="They chose not to answer: don't ask it again.")
