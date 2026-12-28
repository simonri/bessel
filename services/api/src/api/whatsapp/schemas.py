from datetime import datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, Field, StringConstraints

from api.common.schemas import Schema

Id = Annotated[str, StringConstraints(min_length=1, max_length=100, pattern=r"^[^\x00]+$")]
Name = Annotated[str, StringConstraints(min_length=1, max_length=200, pattern=r"^[^\x00]+$")]


class IncomingReply(Schema):
  message_id: Id = Field(description="The message that is answered.")
  sender: Name | None = Field(description="Who wrote that one. None when the user did.")
  text: Annotated[str, StringConstraints(max_length=1000, pattern=r"^[^\x00]*$")] | None = Field(description="What it said, in short, if that is known.")


class IncomingMessage(Schema):
  chat_id: Id
  message_id: Id
  chat_name: Name
  is_group: bool
  sender: Name | None = Field(description="None when the user wrote it.")
  sent_at: AwareDatetime
  text: str | None = Field(max_length=70_000, description="None when it was deleted in WhatsApp, which deletes it here too.")
  reply_to: IncomingReply | None = None


class IncomingReaction(Schema):
  chat_id: Id
  message_id: Id = Field(description="The message it is about.")
  sender_id: Id = Field(description="Who reacted, the same each time: one has one reaction to a message, and one vote in a poll.")
  sender: Name | None = Field(description="None when the user reacted.")
  reacted_at: AwareDatetime
  kind: Literal["emoji", "vote"] = "emoji"
  emoji: Annotated[str, StringConstraints(min_length=1, max_length=500, pattern=r"^[^\x00]+$")] | None = Field(
    description="The emoji, or what was voted for. None when it was taken back."
  )


class IncomingMessages(Schema):
  messages: list[IncomingMessage] = Field(max_length=500, description="May be empty: that only says the reader is running.")
  reactions: list[IncomingReaction] = Field(default=[], max_length=500)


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


class WhatsAppReaction(Schema):
  sender: str | None = Field(description="None when the user reacted.")
  emoji: str | None
  vote: str | None = Field(description="What they voted for, in a poll.")
  at: datetime


class WhatsAppReply(Schema):
  sender: str | None = Field(description="None when the user wrote it.")
  text: str | None = Field(description="Its beginning. None when it was deleted or isn't known.")


class WhatsAppHit(Schema):
  chat_id: str
  chat: str
  at: datetime
  sender: str | None = Field(description="None when the user wrote it.")
  text: str
  reply_to: WhatsAppReply | None = Field(description="The message it answers.")
  reactions: list[WhatsAppReaction] = Field(description="Oldest first.")


class WhatsAppText(Schema):
  at: datetime
  sender: str | None = Field(description="None when the user wrote it.")
  text: str
  reply_to: WhatsAppReply | None = Field(description="The message it answers.")
  reactions: list[WhatsAppReaction] = Field(description="Oldest first.")
