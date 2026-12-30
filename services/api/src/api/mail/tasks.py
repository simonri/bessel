from datetime import timedelta
from uuid import UUID

import httpx
import structlog

from api.calendars.locks import AccountBusyError, account_lock
from api.common.utils import utc_now
from api.logging import Logger
from api.mail.provider import MailAuthError, MailBusyError, MailProviderError
from api.mail.repository import MailAccountRepository, MailFileRepository, MailMessageRepository, MailOutgoingRepository
from api.mail.sending import KEEP_SENT, KEEP_UNSENT_FILES, SEND_MAIL_ACTOR, recover, send_mail
from api.mail.store import keep_since
from api.mail.sync import record_failure, sync_account
from api.models.mail import MailProvider
from api.redis import Redis
from api.worker import AsyncSessionMaker, CronTrigger, RedisMiddleware, TaskPriority, actor, enqueue_job

log: Logger = structlog.get_logger()

SYNC_MAIL_ACTOR = "sync_mail_account"
# Asked for by an open page at most this often. iCloud is signed in to anew each time, and refuses who does it too often.
CHECK_EVERY = {MailProvider.google: timedelta(seconds=8), MailProvider.icloud: timedelta(seconds=20)}
BUSY_PAUSE_SECONDS = 60
# A little under two minutes and one, so a run that ended a few seconds late isn't skipped the next time.
SYNC_EVERY = {MailProvider.google: timedelta(seconds=110), MailProvider.icloud: timedelta(seconds=50)}
# iCloud now and then refuses a password that is right, so one refusal isn't taken for the truth.
ICLOUD_REFUSALS = 3
REFUSALS_TTL_SECONDS = 3600


def _following_key(account_id: str) -> str:
  return f"mail:following:{account_id}"


def _refusals_key(account_id: str) -> str:
  return f"mail:refused:{account_id}"


async def request_check(redis: Redis, account_id: UUID, provider: MailProvider) -> bool:
  """Whether a check starts now: not when one just did, or while older mail is fetched, which looks for new mail too."""
  if await redis.exists(_following_key(str(account_id))):
    return False
  if not await redis.set(f"mail:checked:{account_id}", "1", nx=True, ex=CHECK_EVERY[provider]):
    return False
  enqueue_job(SYNC_MAIL_ACTOR, str(account_id))
  return True


async def _follow(redis: Redis, account_id: str, seconds: int) -> None:
  # Only one next piece is ever waiting, however many asked for a sync in between.
  if await redis.set(_following_key(account_id), "1", nx=True, ex=seconds + 120):
    enqueue_job(SYNC_MAIL_ACTOR, account_id, True, delay=seconds * 1000)


@actor(actor_name=SYNC_MAIL_ACTOR, priority=TaskPriority.MEDIUM, max_retries=0)
async def sync_mail_account(account_id: str, following: bool = False) -> None:
  redis = RedisMiddleware.get()
  if following:
    await redis.delete(_following_key(account_id))
  elif await redis.exists(_following_key(account_id)):
    # The next piece is on its way and looks for changes first.
    return
  try:
    async with account_lock(redis, account_id):
      await _sync(redis, account_id)
  except AccountBusyError:
    log.info("mail_sync_skipped_busy", account_id=account_id)


async def _sync(redis: Redis, account_id: str) -> None:
  try:
    result = await sync_account(AsyncSessionMaker, UUID(account_id))
  except MailBusyError:
    await _follow(redis, account_id, BUSY_PAUSE_SECONDS)
    return
  except MailAuthError as error:
    refusals = await redis.incr(_refusals_key(account_id))
    await redis.expire(_refusals_key(account_id), REFUSALS_TTL_SECONDS)
    async with AsyncSessionMaker() as session:
      account = await MailAccountRepository.from_session(session).get_by_id(UUID(account_id))
      icloud = account is not None and account.provider == MailProvider.icloud
    await record_failure(AsyncSessionMaker, UUID(account_id), error, final=not icloud or refusals >= ICLOUD_REFUSALS)
    log.info("mail_sign_in_refused", account_id=account_id, refusals=refusals)
    return
  except (MailProviderError, httpx.HTTPError) as error:
    log.warning("mail_sync_failed", account_id=account_id, exc_info=True)
    failure = error if isinstance(error, MailProviderError) else MailProviderError("The mail provider didn't answer")
    await record_failure(AsyncSessionMaker, UUID(account_id), failure, final=False)
    return
  await redis.delete(_refusals_key(account_id))
  if result is not None and result.again_in is not None:
    await _follow(redis, account_id, result.again_in)


@actor(cron_trigger=CronTrigger(minute="*"), priority=TaskPriority.MEDIUM, max_retries=0)
async def sync_due_mail_accounts() -> None:
  now = utc_now()
  async with AsyncSessionMaker() as session:
    due = await MailAccountRepository.from_session(session).list_due({provider: now - every for provider, every in SYNC_EVERY.items()})
  for account_id in due:
    enqueue_job(SYNC_MAIL_ACTOR, str(account_id))


@actor(actor_name=SEND_MAIL_ACTOR, priority=TaskPriority.HIGH, max_retries=0)
async def send_waiting_mail(outgoing_id: str) -> None:
  result = await send_mail(AsyncSessionMaker, UUID(outgoing_id))
  if result.again_in is not None:
    enqueue_job(SEND_MAIL_ACTOR, outgoing_id, delay=result.again_in * 1000)
  if result.sent_from is not None:
    enqueue_job(SYNC_MAIL_ACTOR, str(result.sent_from))


@actor(cron_trigger=CronTrigger(minute="*"), priority=TaskPriority.HIGH, max_retries=0)
async def recover_outgoing_mail() -> None:
  for outgoing_id in await recover(AsyncSessionMaker):
    enqueue_job(SEND_MAIL_ACTOR, str(outgoing_id))


@actor(cron_trigger=CronTrigger(hour=4, minute=10, timezone="Europe/Stockholm"), priority=TaskPriority.LOW, max_retries=0)
async def forget_old_mail_texts() -> None:
  """Mail grows older than a year while it is here, or is thrown away: then its text goes, and is read from the provider
  when it is opened."""
  async with AsyncSessionMaker() as session:
    messages = MailMessageRepository.from_session(session)
    forgotten = await messages.forget_bodies_before(keep_since()) + await messages.forget_thrown_away()
    # Before the mails they were in, which say that they have been sent.
    await MailFileRepository.from_session(session).forget(utc_now() - KEEP_UNSENT_FILES)
    await MailOutgoingRepository.from_session(session).forget_sent(utc_now() - KEEP_SENT)
  if forgotten:
    log.info("mail_texts_forgotten", count=forgotten)
