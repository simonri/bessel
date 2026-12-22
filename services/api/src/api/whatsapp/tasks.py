import structlog

from api.common.utils import utc_now
from api.logging import Logger
from api.whatsapp.repository import WhatsAppRepository
from api.whatsapp.service import KEPT_FOR
from api.worker import AsyncSessionMaker, CronTrigger, TaskPriority, actor

log: Logger = structlog.get_logger()


@actor(cron_trigger=CronTrigger(hour="*", minute="50"), priority=TaskPriority.LOW, max_retries=0)
async def delete_old_whatsapp_messages() -> None:
  async with AsyncSessionMaker() as session:
    deleted = await WhatsAppRepository.from_session(session).remove_older_than(utc_now() - KEPT_FOR)
  if deleted:
    log.info("whatsapp_messages_deleted", count=deleted)
