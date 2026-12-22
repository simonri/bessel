from typing import Annotated

from mcp.server.mcpserver import Context
from pydantic import Field

from api.common.schemas import Schema
from api.mcp.context import user_session
from api.mcp.tools.common import ToolSpec, read, write
from api.prepared.schemas import NewWork, ReviewedWork
from api.prepared.service import prepared_work_service


class ReviewedWorks(Schema):
  works: list[ReviewedWork] = Field(description="The latest first, everything still waiting included.")


async def prepare_work(ctx: Context, work: NewWork) -> ReviewedWork:
  """Leave work you have done the first part of on the user's Today page, to take over with a click, send back or drop.
  For scheduled runs: a comparison with a recommendation, a text ready to send, a form's answers, a plan. Only what is
  finished enough to use and saves them real time; nothing at all is better than half good. Approving moves the result
  into a task and does nothing else, so never write as if something was sent, booked or paid."""
  async with user_session(ctx) as (session, user):
    return await prepared_work_service.leave(session, user, work)


async def get_prepared_work(ctx: Context, days: Annotated[int, Field(ge=1, le=90, description="How many days back.")] = 30) -> ReviewedWorks:
  """What was prepared for the user and what they did with it: approved, sent back with a note, or dropped. Read it before
  preparing anything: redo what was sent back first, never prepare the same thing again, and choose more like what they
  approved."""
  async with user_session(ctx) as (session, user):
    return ReviewedWorks(works=await prepared_work_service.reviewed(session, user, days))


TOOLS: list[ToolSpec] = [
  read(get_prepared_work, "Prepared work"),
  write(prepare_work, "Prepare work", overwrites=True),
]
