from datetime import datetime
from typing import Annotated

from pydantic import AwareDatetime, Field, StringConstraints

from api.common.schemas import Schema

Id = Annotated[str, StringConstraints(min_length=1, max_length=100, pattern=r"^[^\x00]+$")]
Name = Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^\x00]+$")]


class IncomingMessage(Schema):
  chat_id: Id
  message_id: Id
  chat_name: Name
  is_group: bool
  sender: Name | None = Field(description="None when the user wrote it.")
  sent_at: AwareDatetime
  text: str | None = Field(max_length=70_000, description="None when it was deleted in WhatsApp, which deletes it here too.")


class IncomingMessages(Schema):
  messages: list[IncomingMessage] = Field(max_length=500, description="May be empty: that only says the reader is running.")


class WhatsAppStatus(Schema):
  last_heard_at: datetime | None = Field(description="When the reader on the user's computer last reported in. None when there is none.")
  messages: int = Field(description="How many messages are kept.")


class WhatsAppChat(Schema):
  chat_id: str
  name: str
  is_group: bool
  messages: int
  first_at: datetime
  last_at: datetime


class WhatsAppHit(Schema):
  chat_id: str
  chat: str
  at: datetime
  sender: str | None = Field(description="None when the user wrote it.")
  text: str


class WhatsAppText(Schema):
  at: datetime
  sender: str | None = Field(description="None when the user wrote it.")
  text: str
