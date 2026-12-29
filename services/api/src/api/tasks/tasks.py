import structlog

from api.common.utils import utc_now
from api.logging import Logger
from api.tasks.assignment import assignment_service
from api.worker import AsyncSessionMaker, CronTrigger, TaskPriority, actor

log: Logger = structlog.get_logger()


# After the night's run, which starts 05:30.
@actor(cron_trigger=CronTrigger(hour=7, minute=0, timezone="Europe/Stockholm"), priority=TaskPriority.LOW, max_retries=0)
async def hand_back_unfinished_tasks() -> None:
  async with AsyncSessionMaker() as session:
    returned = await assignment_service.hand_back_unfinished(session, utc_now())
  if returned:
    log.info("tasks_handed_back", count=len(returned))
