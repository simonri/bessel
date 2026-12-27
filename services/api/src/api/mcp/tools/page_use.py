from mcp.server.mcpserver import Context

from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read
from api.page_visits.schemas import PageUseResponse
from api.page_visits.service import page_visit_service


async def get_page_use(ctx: Context) -> PageUseResponse:
  """Which pages of Bessel the user opens, for judging what can go. Names that start with "ios-" are
  pages of the iPhone app, counted since 2026-12-28. Canvas widgets aren't counted."""
  async with user_session(ctx) as (session, user):
    return await page_visit_service.use(session, user)


TOOLS: list[ToolSpec] = [
  read(get_page_use, "Page use"),
]
