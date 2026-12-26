from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.schemas import Schema
from api.lookups.schemas import LookupAnswer, LookupSchema, LookupState
from api.lookups.service import lookup_service
from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read, write


class Lookups(Schema):
  lookups: list[LookupSchema]


class LookupLeft(Schema):
  state: LookupState
  tries: int


async def get_lookups(
  ctx: Context,
  search: Annotated[str | None, Field(max_length=200, description="Words from an earlier one. Finds closed ones instead.")] = None,
) -> Lookups:
  """What the user wonders and left for you to find out, on their Today page: those with state 'waiting' need an answer,
  through answer_lookup. `entries` is the whole conversation, so a follow-up is answered knowing what came before."""
  async with user_session(ctx) as (session, user):
    if search:
      return Lookups(lookups=(await lookup_service.closed(session, user, search, limit=20)).items)
    return Lookups(lookups=(await lookup_service.open(session, user)).open)


async def answer_lookup(ctx: Context, answer: LookupAnswer) -> LookupLeft:
  """Answer something the user wonders. Look in mail and what is attached to it, transactions, calendar, memory and the
  web first. It stays on Today until the user closes it. Never act on it: no booking, no message, no payment."""
  async with user_session(ctx) as (session, user):
    lookup = await lookup_service.answer(session, user, answer)
  return LookupLeft(state=lookup.state, tries=lookup.tries)


TOOLS: list[ToolSpec] = [
  read(get_lookups, "What the user wonders"),
  write(answer_lookup, "Answer what the user wonders"),
]
