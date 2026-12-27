"""Tools exposed over MCP, one module per area.

Each tool resolves the caller from the bearer token via `user_session` and goes
through the same repositories and services as the REST endpoints. Tools never
delete anything, and money is only ever read; the terms of a subscription can be written down.
"""

from api.mcp.tools import (
  activity,
  agent_usage,
  briefing,
  calendar,
  contacts,
  counters,
  focus,
  health,
  location,
  lookups,
  mail,
  memory,
  money,
  moods,
  notes,
  page_use,
  patterns,
  prepared,
  questions,
  recipes,
  subscriptions,
  tasks,
  time_tracking,
  weather,
  whatsapp,
)
from api.mcp.tools.common import ToolSpec

TOOLS: list[ToolSpec] = [
  *memory.TOOLS,
  *tasks.TOOLS,
  *calendar.TOOLS,
  *recipes.TOOLS,
  *contacts.TOOLS,
  *health.TOOLS,
  *activity.TOOLS,
  *patterns.TOOLS,
  *page_use.TOOLS,
  *location.TOOLS,
  *mail.TOOLS,
  *time_tracking.TOOLS,
  *agent_usage.TOOLS,
  *counters.TOOLS,
  *money.TOOLS,
  *weather.TOOLS,
  *notes.TOOLS,
  *focus.TOOLS,
  *briefing.TOOLS,
  *questions.TOOLS,
  *prepared.TOOLS,
  *lookups.TOOLS,
  *subscriptions.TOOLS,
  *moods.TOOLS,
  *whatsapp.TOOLS,
]
