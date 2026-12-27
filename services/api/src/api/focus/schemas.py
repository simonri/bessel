from datetime import date
from typing import Self
from uuid import UUID

from pydantic import Field, model_validator

from api.common.schemas import Schema
from api.models.daily_focus import FocusState

ANSWER_MAX = 4000


class Focus(Schema):
  id: UUID
  day: date
  title: str = Field(description="The one thing, in a few words.")
  why: str | None = Field(description="Why this and why today, in a sentence.")
  task_id: UUID | None
  done: bool
  state: FocusState = Field(description="moved: put off to the next day. dropped: let go, though its task is still there.")
  url: str | None = Field(description="Where it is done: a web page, or tel: and a number to call.")
  asks: str | None = Field(description="Set when writing a few words is the whole of it: what to write.")
  answer: str | None = Field(description="What the user wrote.")


class FocusResponse(Schema):
  focus: Focus | None


class FocusUpdate(Schema):
  done: bool | None = Field(default=None, description="The same as the state done or open. Send one of them.")
  state: FocusState | None = Field(default=None, description="open takes back what was said before.")
  answer: str | None = Field(default=None, max_length=ANSWER_MAX, description="What was asked for in `asks`; it is done then.")

  @model_validator(mode="after")
  def _says_one_thing(self) -> Self:
    if (self.done is None) == (self.state is None):
      raise ValueError("Send done or state")
    if self.answer is not None and self.said != FocusState.done:
      raise ValueError("An answer is for when it is done")
    return self

  @property
  def said(self) -> FocusState:
    return self.state or (FocusState.done if self.done else FocusState.open)


class FocusHistory(Schema):
  days: list[Focus] = Field(description="Newest first; days without one are left out.")
  done: int
