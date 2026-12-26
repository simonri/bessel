from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.briefing.schemas import ITEMS_MAX, BriefingSchema, NewItem, PastBriefing
from api.briefing.service import briefing_service
from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read, write


class PastBriefings(Schema):
  days: list[PastBriefing] = Field(description="Newest first; days without one are left out.")


async def leave_briefing(
  ctx: Context,
  items: Annotated[list[NewItem], Field(max_length=ITEMS_MAX, description="Dearest first. Empty when nothing costs to miss.")],
  closing: Annotated[str | None, Field(max_length=300, description="One line that lets the user let go of the rest. Only when it is true.")] = None,
) -> BriefingSchema:
  """Put what costs to miss today on the user's Today page, each with a click to finish it, put it off or open where it is
  done. For the morning run: only what has a real consequence within a week, never the day's one thing (set_focus) or
  what waits as a question or prepared work, which stand there already. Leaving it again today replaces it."""
  async with user_session(ctx) as (session, user):
    return await briefing_service.leave(session, user, items, closing)


async def get_briefing(ctx: Context, days: Annotated[int, Field(ge=1, le=90, description="How many days back, today included.")] = 7) -> PastBriefings:
  """What earlier briefings said and what the user clicked. What they put off again and again needs a smaller step or
  shouldn't be there."""
  async with user_session(ctx) as (session, user):
    return PastBriefings(days=await briefing_service.history(session, user, days))


TOOLS: list[ToolSpec] = [
  read(get_briefing, "Briefing"),
  write(leave_briefing, "Leave briefing", idempotent=True, overwrites=True),
]
