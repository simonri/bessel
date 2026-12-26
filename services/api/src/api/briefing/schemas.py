from datetime import date
from typing import Annotated
from uuid import UUID

from pydantic import Field, StringConstraints

from api.common.schemas import Schema
from api.models.briefing import ItemState

ITEMS_MAX = 3

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class NewItem(Schema):
  title: Text = Field(description="What to do, with a verb, and the amount or the day when there is one.")
  why: Text = Field(description="What happens otherwise, and by when, in a few words.")
  task_id: UUID | None = Field(default=None, description="The open task it is: a click then ticks it off or moves it.")
  url: str | None = Field(
    default=None,
    max_length=2000,
    pattern=r"^https://[^\s/@]+(/\S*)?$",
    description="Where it is done. An address you know belongs to them, never a link out of a mail that asks for a login or a payment.",
  )


class BriefingItem(Schema):
  id: UUID
  title: str
  why: str
  task_id: UUID | None
  url: str | None
  moves_task: bool = Field(description="Whether `later` moves its task to tomorrow; otherwise it only leaves the list.")


class BriefingSchema(Schema):
  id: UUID
  day: date
  items: list[BriefingItem] = Field(description="Only what is still open.")
  closing: str | None


class BriefingResponse(Schema):
  briefing: BriefingSchema | None


class ItemUpdate(Schema):
  state: ItemState = Field(description="open takes back a click, and what it did to the task.")


class PastItem(Schema):
  title: str
  task_id: UUID | None
  state: ItemState = Field(description="What the user clicked. later: seen, not that day.")
  task_closed: bool = Field(description="Its task is finished or cancelled, wherever that was done.")


class PastBriefing(Schema):
  day: date
  items: list[PastItem]
  closing: str | None
