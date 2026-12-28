from datetime import UTC, datetime, time, timedelta
from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.dates import Day, check_order, parse_day, today_in, zone_for
from api.mcp.tools.common import ToolSpec, read
from api.models.user import User
from api.whatsapp.schemas import WhatsAppChat, WhatsAppHit, WhatsAppText
from api.whatsapp.service import whatsapp_service

PAGE = 200

ArrivedParam = Annotated[
  int | None,
  Field(
    ge=1,
    le=365,
    description="""Only what reached Bessel in the last this many days, for a routine catching up: new messages, and older ones
that got a reaction. Old messages can arrive late.""",
  ),
]
ChatParam = Annotated[str, Field(description="From list_whatsapp_chats.")]


class WhatsAppChats(Schema):
  chats: list[WhatsAppChat] = Field(description="Most recently active first.")


class WhatsAppConversation(Schema):
  messages: list[WhatsAppText] = Field(description="Oldest first.")
  next_offset: int | None = Field(description="Pass as `offset` for the messages before these. None when there are none.")


class WhatsAppHits(Schema):
  messages: list[WhatsAppHit] = Field(description="Latest first.")
  more: bool = Field(description="There are earlier ones too: narrow the search or raise `limit`.")


def _window(user: User, start: str | None, end: str | None) -> tuple[datetime | None, datetime | None]:
  """[start of `start`, end of `end`) in the user's timezone, each open when not given."""
  tz = zone_for(user)
  first, last = (parse_day(day, today_in(tz)) if day else None for day in (start, end))
  check_order(first, last)
  return (
    datetime.combine(first, time.min, tzinfo=tz).astimezone(UTC) if first else None,
    datetime.combine(last + timedelta(days=1), time.min, tzinfo=tz).astimezone(UTC) if last else None,
  )


async def list_whatsapp_chats(
  ctx: Context,
  name: Annotated[str | None, Field(description="Part of the person's or group's name.")] = None,
  arrived_days: ArrivedParam = None,
) -> WhatsAppChats:
  """The user's WhatsApp chats and groups, without what was said. Private: only when the user asks about them, or in a
  routine of theirs that says to."""
  async with user_session(ctx) as (session, user):
    return WhatsAppChats(chats=await whatsapp_service.chats(session, user.id, name=name, arrived_days=arrived_days))


async def read_whatsapp_chat(
  ctx: Context,
  chat_id: ChatParam,
  start: Day | None = None,
  end: Day | None = None,
  arrived_days: ArrivedParam = None,
  offset: Annotated[int, Field(ge=0)] = 0,
) -> WhatsAppConversation:
  """What was said in one WhatsApp chat, and the calls in it: the latest 200 messages, or those of the days asked for.
  A call is a message in brackets from whoever called, such as "[voice call, 9 min]" or "[video call, not answered]"; what
  was said in it isn't known. Calls to the user from before 26 December 2026 are missing, and later ones can be, so never
  conclude that nobody called. Reactions are on the message they are about, and often are the answer to it; those from
  before 29 December 2026 are missing. Can't be answered from here. Remember what it means for the user, never the messages
  themselves."""
  async with user_session(ctx) as (session, user):
    sent_from, sent_before = _window(user, start, end)
    messages, earlier = await whatsapp_service.read(
      session, user.id, chat_id, sent_from=sent_from, sent_before=sent_before, arrived_days=arrived_days, offset=offset, limit=PAGE
    )
  return WhatsAppConversation(messages=messages, next_offset=offset + PAGE if earlier else None)


async def search_whatsapp(
  ctx: Context,
  query: Annotated[str, Field(min_length=2, max_length=200, pattern=r"\S", description="Words that must all be in the message.")],
  chat_id: Annotated[str | None, Field(description="Only this chat, from list_whatsapp_chats.")] = None,
  start: Day | None = None,
  end: Day | None = None,
  limit: Annotated[int, Field(ge=1, le=100)] = 30,
) -> WhatsAppHits:
  """Search all of the user's WhatsApp messages. It matches words, not meaning: try the languages the people write in.
  Calls are found by "voice call" or "video call". Read around a hit with read_whatsapp_chat and its day. Private in the same way as list_whatsapp_chats."""
  async with user_session(ctx) as (session, user):
    sent_from, sent_before = _window(user, start, end)
    messages, more = await whatsapp_service.search(session, user.id, query, chat_id=chat_id, sent_from=sent_from, sent_before=sent_before, limit=limit)
  return WhatsAppHits(messages=messages, more=more)


TOOLS: list[ToolSpec] = [
  read(list_whatsapp_chats, "WhatsApp chats", open_world=True),
  read(read_whatsapp_chat, "WhatsApp conversation", open_world=True),
  read(search_whatsapp, "Search WhatsApp", open_world=True),
]
