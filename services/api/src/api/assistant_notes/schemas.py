from datetime import datetime
from uuid import UUID

from pydantic import Field

from api.common.schemas import Schema


class AssistantNoteResponse(Schema):
  key: str = Field(description="What the assistant saved it under, e.g. 'morgonrapport'.")
  content: str
  updated_at: datetime


class AssistantNotesResponse(Schema):
  notes: list[AssistantNoteResponse] = Field(description="Most recently updated first.")


class AssistantNoteVersionResponse(Schema):
  id: UUID
  content: str
  saved_at: datetime = Field(description="When it was written.")


class AssistantNoteVersionsResponse(Schema):
  versions: list[AssistantNoteVersionResponse] = Field(description="How the note read before, newest first. What it says now is not among them.")
