from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read
from api.whatsapp.schemas import WhatsAppChat, WhatsAppText
from api.whatsapp.service import KEPT_FOR, whatsapp_service

PAGE = 200

DaysParam = Annotated[int, Field(ge=1, le=KEPT_FOR.days, description="Only messages that reached Bessel in the last this many days.")]


class WhatsAppChats(Schema):
  chats: list[WhatsAppChat] = Field(description="Most recently active first.")


class WhatsAppConversation(Schema):
  messages: list[WhatsAppText] = Field(description="Oldest first.")
  next_offset: int | None = Field(description="Pass as `offset` for the messages after these. None at the end.")


async def list_whatsapp_chats(ctx: Context, days: DaysParam = 14) -> WhatsAppChats:
  """The user's WhatsApp chats, without what was said. Messages are deleted from Bessel two weeks after they came in; what
  they meant lives on in memory. Private: only when the user asks about them, or in a routine of theirs that says to."""
  async with user_session(ctx) as (session, user):
    return WhatsAppChats(chats=await whatsapp_service.chats(session, user.id, days))


async def read_whatsapp_chat(
  ctx: Context,
  chat_id: Annotated[str, Field(description="From list_whatsapp_chats.")],
  days: DaysParam = 14,
  offset: Annotated[int, Field(ge=0)] = 0,
) -> WhatsAppConversation:
  """What was said in one WhatsApp chat. Can't be answered from here. Remember what it means for the user, never the
  messages themselves, and store what others tell about themselves as private."""
  async with user_session(ctx) as (session, user):
    messages = await whatsapp_service.read(session, user.id, chat_id, days, offset=offset, limit=PAGE + 1)
  return WhatsAppConversation(messages=messages[:PAGE], next_offset=offset + PAGE if len(messages) > PAGE else None)


TOOLS: list[ToolSpec] = [
  read(list_whatsapp_chats, "WhatsApp chats", open_world=True),
  read(read_whatsapp_chat, "WhatsApp conversation", open_world=True),
]
