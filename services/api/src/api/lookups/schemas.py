from datetime import date, datetime
from enum import StrEnum
from typing import Annotated, Self
from uuid import UUID

from pydantic import Field, StringConstraints, model_validator

from api.common.schemas import Schema
from api.models.lookup import EntryKind


class LookupState(StrEnum):
  waiting = "waiting"
  answered = "answered"
  # Looked for in vain as many times as it's worth: the user says what to do.
  stuck = "stuck"
  closed = "closed"


Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class LookupSource(Schema):
  label: str = Field(min_length=1, max_length=200, description="Where it says so: 'Mail from the operator, 1 January'.")
  url: str | None = Field(default=None, max_length=2000, pattern=r"^https?://[^\s/@]+(/\S*)?$", description="Only for a public web page you read.")


class NewReminder(Schema):
  title: str = Field(min_length=1, max_length=200, description="What to do by then, with a verb.")
  due: date = Field(description="In good time before the day itself, so there is time to act.")


class LookupReminder(NewReminder):
  task_id: UUID


class LookupTaskLink(Schema):
  task_id: UUID
  title: str


class LookupEntry(Schema):
  kind: EntryKind
  text: str
  details: str | None = None
  sources: list[LookupSource] = []
  unsure: str | None = None
  next_step: str | None = None
  reminder: LookupReminder | None = None
  done: bool = Field(default=False, description="Not a question: `text` says what was done about it.")
  tasks: list[LookupTaskLink] = Field(default=[], description="Tasks it became.")
  at: datetime


class LookupSchema(Schema):
  id: UUID
  question: str
  state: LookupState
  new: bool = Field(description="Has an answer the user hasn't opened.")
  turn: int = Field(description="How many times the user has asked in this conversation.")
  tries: int = Field(description="Times it was looked for in vain since the user last asked.")
  entries: list[LookupEntry] = Field(description="The whole conversation, oldest first.")
  created_at: datetime
  closed_at: datetime | None


class LookupsResponse(Schema):
  open: list[LookupSchema] = Field(description="New answers first, then what needs the user, then what is still looked for.")
  closed: int = Field(description="How many are closed, to look back at.")


class ClosedLookups(Schema):
  items: list[LookupSchema]
  total_count: int


class LookupCreate(Schema):
  text: Question


class LookupAsked(Schema):
  lookup: LookupSchema
  earlier: LookupSchema | None = Field(description="Something alike that was answered before.")


class LookupUpdate(Schema):
  closed: bool | None = Field(default=None, description="true when the user is done with it, false to take that back.")
  seen: bool | None = Field(default=None, description="The user opened the answer.")
  again: bool | None = Field(default=None, description="Look some more for what wasn't found.")


class LookupTask(Schema):
  task_id: UUID
  task_title: str


class LookupAnswer(Schema):
  lookup_id: UUID
  turn: int = Field(description="From get_lookups, so an answer never lands on something the user asked since.")
  found: bool = Field(description="False when you couldn't find it. It is then tried again another night, three times at most.")
  done: bool = Field(
    default=False,
    description="With found, for a thing to do, to remember or a complaint. `answer` then says what you did and what is different from now on.",
  )
  task_ids: list[UUID] = Field(default=[], max_length=10, description="The user's tasks it became: add them with add_tasks first.")
  answer: str = Field(
    min_length=1, max_length=600, description="The answer first, in one or two sentences. Not found: where you looked and what is missing, never a guess."
  )
  details: str | None = Field(default=None, max_length=10_000, description="Markdown, only when more is needed: a comparison, the steps.")
  sources: list[LookupSource] = Field(default=[], max_length=10)
  unsure: str | None = Field(default=None, max_length=1000, description="What you couldn't check or had to assume.")
  next_step: str | None = Field(default=None, max_length=200, description="If the user has to do something: the task's title, with a verb.")
  reminder: NewReminder | None = Field(default=None, description="When the answer matters on a later day. Becomes a task at once.")

  @model_validator(mode="after")
  def _says_where_it_is_from(self) -> Self:
    if self.done and not self.found:
      raise ValueError("`done` needs `found`: it is either dealt with or not")
    if self.found and not self.done and not self.sources:
      raise ValueError("Say where the answer is from in `sources`")
    if not self.found and self.reminder:
      raise ValueError("A reminder needs an answer")
    return self
