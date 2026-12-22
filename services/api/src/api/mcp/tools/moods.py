from datetime import timedelta
from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.utils import utc_now
from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read
from api.moods.endpoints import shown
from api.moods.repository import MoodRepository
from api.moods.schemas import MoodsResponse


async def get_moods(ctx: Context, days: Annotated[int, Field(ge=1, le=90, description="How many days back.")] = 14) -> MoodsResponse:
  """When the user felt tired, stressed, low or energetic, and why if they said. They only mark what differs: no mark is a
  day like most, not missing data. Look for what comes before them."""
  async with user_session(ctx) as (session, user):
    marks = await MoodRepository.from_session(session).since(user.id, utc_now() - timedelta(days=days))
  return MoodsResponse(moods=[shown(mark) for mark in marks])


TOOLS: list[ToolSpec] = [read(get_moods, "Moods")]
