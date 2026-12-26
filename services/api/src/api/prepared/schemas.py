from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import Field, model_validator

from api.common.schemas import Schema
from api.models.prepared_work import WorkStatus

# Leaves room for it in the notes of a task that already has some.
MAX_RESULT = 15_000

RESULT_HELP = """The finished work itself in Markdown, not a description of it: the comparison with a recommendation, the text to
send, the numbers. The answer first, then the sources as links."""


class NewWork(Schema):
  work_id: UUID | None = Field(default=None, description="Set to replace a version the user sent back, or one still waiting.")
  title: str = Field(min_length=1, max_length=200, description="What is ready, in a few words: 'Three servers to move to, compared'.")
  why: str = Field(min_length=1, max_length=500, description="Why this, and why now, in one sentence.")
  next_step: str = Field(
    min_length=1, max_length=200, description="What the user does with it, with a verb. Becomes the task's title when no task_id is given."
  )
  result: str = Field(
    min_length=1,
    max_length=MAX_RESULT,
    description=RESULT_HELP,
  )
  unsure: str | None = Field(default=None, max_length=1000, description="What you couldn't check or had to assume.")
  private: bool = Field(
    default=False,
    description="Keeps it off Today on the computer: it waits in Life, and Today only counts it. The phone shows it. The next step becomes a task's title, so word it neutrally.",
  )
  task_id: UUID | None = Field(default=None, description="The open task it is the first part of.")


class PreparedWorkSchema(Schema):
  id: UUID
  title: str
  why: str
  next_step: str
  result: str
  unsure: str | None
  private: bool
  task_id: UUID | None
  created_at: datetime


class PreparedWorkResponse(Schema):
  ready: list[PreparedWorkSchema]
  being_redone: int = Field(description="Sent back and waiting for a new version.")


class WorkDecision(Schema):
  status: Literal[WorkStatus.ready, WorkStatus.changes, WorkStatus.discarded] = Field(description="ready takes back a decision.")
  note: str | None = Field(default=None, max_length=2000)

  @model_validator(mode="after")
  def _says_what_to_change(self) -> Self:
    if self.status == WorkStatus.changes and not (self.note or "").strip():
      raise ValueError("Say what should be different")
    return self


class ApprovedWork(Schema):
  task_id: UUID
  task_title: str
  created: bool = Field(description="False when it was added to a task that was there already.")


class ReviewedWork(Schema):
  id: UUID
  status: WorkStatus
  title: str
  next_step: str
  result: str | None = Field(description="Only for what still waits or was sent back.")
  task_id: UUID | None
  note: str | None = Field(description="What the user said when sending it back or dropping it. Learn from it.")
  created_at: datetime
  decided_at: datetime | None
