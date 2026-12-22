from datetime import date
from uuid import UUID

from pydantic import Field

from api.common.schemas import Schema


class Focus(Schema):
  id: UUID
  day: date
  title: str = Field(description="The one thing, in a few words.")
  why: str | None = Field(description="Why this and why today, in a sentence.")
  task_id: UUID | None
  done: bool


class FocusResponse(Schema):
  focus: Focus | None


class FocusUpdate(Schema):
  done: bool


class FocusHistory(Schema):
  days: list[Focus] = Field(description="Newest first; days without one are left out.")
  done: int
