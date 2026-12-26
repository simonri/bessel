from datetime import timedelta

import structlog

from api.activity.repository import ActivityRepository
from api.activity.service import CONSOLIDATION_SLOT_SECS, MAX_GAP_SECS, ActivityService, ConsolidationError
from api.common.utils import utc_now
from api.logging import Logger
from api.worker import AsyncSessionMaker, CronTrigger, TaskPriority, actor

log: Logger = structlog.get_logger()

# Titles name the mail, document or page on screen; after a month only the app and time are kept.
DETAILS_KEPT_FOR = timedelta(days=30)


@actor(cron_trigger=CronTrigger(hour="4", minute="40"), priority=TaskPriority.LOW, max_retries=0)
async def forget_old_window_titles() -> None:
  """Clears old titles, and then the events that say nothing new without them. Each day is a transaction of its own, so
  a night cut short goes on where it was."""
  before_ts = int((utc_now() - DETAILS_KEPT_FOR).timestamp())
  async with AsyncSessionMaker() as session:
    cleared = await ActivityRepository.from_session(session).forget_titles_before(before_ts)
  log.info("activity_titles_forgotten", count=cleared)

  async with AsyncSessionMaker() as session:
    days = await ActivityRepository.from_session(session).get_repetitive_days(before_ts, max_gap=MAX_GAP_SECS, slot=CONSOLIDATION_SLOT_SECS)
  removed = 0
  for day in days:
    try:
      async with AsyncSessionMaker() as session:
        removed += await ActivityService().consolidate_day(ActivityRepository.from_session(session), day, before_ts)
    except ConsolidationError:
      log.exception("activity_consolidation_undone", user_id=str(day.user_id), source=day.source, day=day.day)
  log.info("activity_consolidated", days=len(days), removed=removed)
