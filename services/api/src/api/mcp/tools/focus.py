from datetime import timedelta
from typing import Annotated
from uuid import UUID

from mcp.server.mcpserver import Context
from pydantic import Field

from api.focus.schemas import Focus, FocusHistory
from api.focus.service import focus_service
from api.mcp.context import user_session
from api.mcp.dates import DAY_HELP, parse_day, today_for
from api.mcp.tools.common import ToolSpec, read, write


async def get_focus(ctx: Context, days: Annotated[int, Field(ge=1, le=90, description="How many days back, today included.")] = 14) -> FocusHistory:
  """The one thing chosen for each day and whether it got done: how much the user really manages, and today's."""
  async with user_session(ctx) as (session, user):
    today = today_for(user)
    history = list(await focus_service.history(session, user, today - timedelta(days=days - 1), today + timedelta(days=1)))
  return FocusHistory(days=history, done=sum(focus.done for focus in history))


async def set_focus(
  ctx: Context,
  title: Annotated[str, Field(min_length=1, max_length=200, description="The one thing, as something to do: 'Pay the hosting invoice'.")],
  why: Annotated[str, Field(min_length=1, max_length=500, description="Why this and why today, in one sentence, with what happens otherwise.")],
  day: Annotated[str, Field(description=f"The day: {DAY_HELP}.")] = "today",
  task_id: Annotated[UUID | None, Field(description="The task it is, when there is one: finishing it finishes this.")] = None,
) -> Focus:
  """Choose the one thing that matters most on a day. Bessel shows it first on Today, which others may see: nothing
  private in it. One per day; choosing again replaces it."""
  async with user_session(ctx) as (session, user):
    when = parse_day(day, today_for(user))
    return await focus_service.choose(session, user, when, title=title.strip(), why=why.strip(), task_id=task_id)


TOOLS: list[ToolSpec] = [
  read(get_focus, "Focus"),
  write(set_focus, "Set focus", idempotent=True, overwrites=True),
]
