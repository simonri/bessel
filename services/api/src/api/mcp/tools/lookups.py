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
  """What the user left for you under "For Claude" on their Today page: questions, things to do, and complaints about how
  something works. Those with state 'waiting' need an answer, through answer_lookup. `entries` is the whole conversation,
  so a follow-up is answered knowing what came before."""
  async with user_session(ctx) as (session, user):
    if search:
      return Lookups(lookups=(await lookup_service.closed(session, user, search, limit=20)).items)
    return Lookups(lookups=(await lookup_service.open(session, user)).open)


async def answer_lookup(ctx: Context, answer: LookupAnswer) -> LookupLeft:
  """Answer something the user left for you. A question: look in mail and what is attached to it, transactions, calendar,
  memory and the web first. Something to do or to remember: put it where it belongs (add_tasks, save_events, remember) and
  link the tasks. A complaint: find what caused it and change that, so it doesn't happen again; the same complaint twice
  means the last fix didn't work. It stays on Today until the user closes it. No booking, no message, no payment."""
  async with user_session(ctx) as (session, user):
    lookup = await lookup_service.answer(session, user, answer)
  return LookupLeft(state=lookup.state, tries=lookup.tries)


TOOLS: list[ToolSpec] = [
  read(get_lookups, "What the user left for Claude"),
  write(answer_lookup, "Answer what the user left"),
]
