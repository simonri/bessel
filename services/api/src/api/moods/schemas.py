from datetime import datetime
from uuid import UUID

from pydantic import Field

from api.common.schemas import Schema
from api.models.mood import Mood


class NewMood(Schema):
  mood: Mood


class MoodUpdate(Schema):
  why: str = Field(min_length=1, max_length=300)


class MoodSchema(Schema):
  id: UUID
  mood: Mood
  why: str | None
  at: datetime


class MoodsResponse(Schema):
  moods: list[MoodSchema] = Field(description="Latest first. Times without a mark were like most: nothing was missed.")
