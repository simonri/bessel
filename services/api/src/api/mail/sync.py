"""Keeps the copy like the mailbox: what changed since last time first, then a piece of the older mail that is still missing.

The provider is asked without a database transaction open, and the answer is written in one: a sync that breaks off
has changed nothing.
"""

from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from uuid import UUID

import anyio
import structlog

from api.calendars import http as provider_http
from api.common.encryption import decrypt
from api.common.utils import utc_now
from api.logging import Logger
from api.mail import imap
from api.mail.apply import MailWriter
from api.mail.gmail import HEADERS_COST, MESSAGE_COST, ROLES, STARRED, UNREAD, Change, GmailClient, HistoryGoneError
from api.mail.imap import FolderMark, KnownFolder
from api.mail.mailbox import MailboxError
from api.mail.provider import MailAuthError, MailBusyError, MailProviderError, RemoteMessage
from api.mail.repository import MailAccountRepository, MailFolderRepository, MailMessageRepository
from api.mail.store import keep_since
from api.models.mail import MailAccount, MailProvider
from api.models.notification import Notification
from api.postgres import AsyncSession

log: Logger = structlog.get_logger()

type SessionMaker = Callable[[], AbstractAsyncContextManager[AsyncSession]]

# A piece at a time: other jobs wait for the same worker, and the newest mail is there within seconds.
FIRST_PIECE = 50
IMAP_PIECE = 100
# What a piece may cost of the 6 000 units a minute Google allows; the rest is for what the user does meanwhile.
GMAIL_PIECE_COST = 2400
GMAIL_PIECE = GMAIL_PIECE_COST // MESSAGE_COST
GMAIL_PAUSE_SECONDS = 30
IMAP_PAUSE_SECONDS = 1


@dataclass(frozen=True)
class SyncResult:
  # Seconds until the next piece, or None when all of it is here.
  again_in: int | None


async def sync_account(session_maker: SessionMaker, account_id: UUID) -> SyncResult | None:
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).get_by_id(account_id)
    if account is None or account.needs_reconnect:
      return None
    provider = account.provider
  if provider == MailProvider.google:
    return await _sync_gmail(session_maker, account_id)
  return await _sync_icloud(session_maker, account_id)


async def _finish(session: AsyncSession, account: MailAccount, *, changed: bool, backfilled: bool) -> None:
  now = utc_now()
  account.last_synced_at = now
  account.sync_error, account.stale_notified_at = None, None
  if backfilled and account.backfilled_at is None:
    account.backfilled_at = now
    changed = True
  if changed:
    account.changed_at = now


# iCloud


async def _sync_icloud(session_maker: SessionMaker, account_id: UUID) -> SyncResult | None:
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).get_by_id(account_id)
    if account is None:
      return None
    username, password = account.username, decrypt(account.encrypted_credentials)
    first = account.last_synced_at is None
    folders = MailFolderRepository.from_session(session)
    uids = await folders.uids(account_id)
    known = {
      f.external_id: KnownFolder(
        FolderMark(f.uid_validity, f.uid_next or 0, f.remote_count or 0, f.mod_seq) if f.uid_validity is not None else None,
        frozenset(uids.get(f.id, ())),
      )
      for f in await folders.list_for_account(account_id)
    }

  read_at = utc_now()

  def read() -> imap.MailboxChanges:
    with imap.signed_in(username, password) as box:
      return box.changes(known, keep_since(read_at).date(), FIRST_PIECE if first else IMAP_PIECE)

  changes = await in_mailbox(read)
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).lock(account_id)
    if account is None:
      return None
    changed = await MailWriter(session, account, read_at=read_at).imap_changes(changes)
    await _finish(session, account, changed=changed, backfilled=changes.complete)
  return SyncResult(None if changes.complete else IMAP_PAUSE_SECONDS)


async def in_mailbox[T](work: Callable[[], T]) -> T:
  try:
    return await anyio.to_thread.run_sync(work)
  except (MailboxError, *imap.MAILBOX_ERRORS) as error:
    raise imap.as_provider_error(error) from error


# Gmail


async def _sync_gmail(session_maker: SessionMaker, account_id: UUID) -> SyncResult | None:
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).get_by_id(account_id)
    if account is None:
      return None
    secret, history_id, backfilled = decrypt(account.encrypted_credentials), account.history_id, account.backfilled_at is not None

  async with provider_http.client() as http:
    gmail = GmailClient(http, secret)
    if history_id is None:
      # Noted before anything is read: what changes while the older mail is fetched is then in the change log.
      profile = await gmail.profile()
      async with session_maker() as session:
        account = await MailAccountRepository.from_session(session).lock(account_id)
        if account is None:
          return None
        account.history_id = profile.history_id
      left = GMAIL_PIECE
    else:
      try:
        left = GMAIL_PIECE - await _gmail_changes(session_maker, gmail, account_id, history_id)
      except HistoryGoneError:
        await _gmail_compare(session_maker, gmail, account_id)
        backfilled, left = False, 0
    if left <= 0:
      return SyncResult(GMAIL_PAUSE_SECONDS)
    if backfilled:
      return await _gmail_texts(session_maker, gmail, account_id, left)
    return await _gmail_older(session_maker, gmail, account_id, left * MESSAGE_COST // HEADERS_COST)


async def _gmail_changes(session_maker: SessionMaker, gmail: GmailClient, account_id: UUID, since: int) -> int:
  """Follows the change log, at most a piece of new mail at a time; returns how many were read."""
  read_at = utc_now()
  folders = await gmail.folders()
  changes: list[Change] = []
  wanted: dict[str, None] = {}
  reached, page = since, None
  while True:
    records, now_at, page = await gmail.history(since, page)
    full = False
    for record in records:
      new = [c.message_id for c in record.changes if c.kind == "added"]
      if wanted and len(wanted) + len(new) > GMAIL_PIECE:
        full = True
        break
      wanted.update(dict.fromkeys(new))
      changes += record.changes
      reached = max(reached, record.id)
    if full:
      break
    if page is None:
      reached = max(reached, now_at)
      break
  deleted = {c.message_id for c in changes if c.kind == "deleted"}
  async with session_maker() as session:
    have = await MailMessageRepository.from_session(session).known_external_ids(account_id, wanted)
  added = await gmail.messages([i for i in wanted if i not in have and i not in deleted])
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).lock(account_id)
    if account is None:
      return 0
    writer = MailWriter(session, account, read_at=read_at)
    here, renamed = await writer.folders.replace(account_id, folders)
    changed = await writer.gmail_changes(changes, added, here)
    listed = {f.external_id for f in folders}
    for external_id, folder in here.items():
      if external_id not in listed:
        # A label that was deleted: the mail that had it stays.
        await writer.folders.delete(folder, flush=True)
        renamed = True
    account.history_id = reached
    await _finish(session, account, changed=changed or renamed, backfilled=False)
  return GMAIL_PIECE if full else len(added)


async def _gmail_older(session_maker: SessionMaker, gmail: GmailClient, account_id: UUID, limit: int) -> SyncResult | None:
  """The next piece of the last year's mail, newest first. Only the headers, so the list is whole three times sooner;
  the texts follow, and one that is opened before then is read when it is."""
  read_at = utc_now()
  folders = await gmail.folders()
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).get_by_id(account_id)
    if account is None:
      return None
    cursor = account.backfill_cursor
  # The same question all day: a page's token only fits the question it was given for.
  query = f"after:{int(keep_since(read_at).replace(hour=0, minute=0, second=0, microsecond=0).timestamp())}"
  missing: list[str] = []
  while True:
    try:
      ids, following = await gmail.list_ids(query, page=cursor, limit=GMAIL_PIECE_COST // HEADERS_COST)
    except (MailAuthError, MailBusyError):
      raise
    except MailProviderError:
      if cursor is None:
        raise
      # The place in the list is no longer known to Gmail: from the top, past what is already here.
      cursor = None
      continue
    async with session_maker() as session:
      have = await MailMessageRepository.from_session(session).known_external_ids(account_id, ids)
    missing = [i for i in ids if i not in have]
    if missing or following is None:
      break
    cursor = following
  piece: list[RemoteMessage] = await gmail.messages(missing[:limit], headers_only=True)
  page_done = len(missing) <= limit
  done = page_done and following is None
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).lock(account_id)
    if account is None:
      return None
    writer = MailWriter(session, account, read_at=read_at)
    await writer.folders.replace(account_id, folders)
    await writer.add_new(piece)
    account.backfill_cursor = None if done else following if page_done else cursor
    await _finish(session, account, changed=bool(piece), backfilled=done)
  return SyncResult(GMAIL_PAUSE_SECONDS)


async def _gmail_texts(session_maker: SessionMaker, gmail: GmailClient, account_id: UUID, limit: int) -> SyncResult:
  read_at = utc_now()
  async with session_maker() as session:
    wanted = await MailMessageRepository.from_session(session).without_text(account_id, keep_since(read_at), limit)
  piece = await gmail.messages(wanted)
  if not piece:
    return SyncResult(None)
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).lock(account_id)
    if account is None:
      return SyncResult(None)
    await MailWriter(session, account, read_at=read_at).add_texts(piece)
    account.changed_at = utc_now()
  return SyncResult(GMAIL_PAUSE_SECONDS if len(wanted) == limit else None)


async def _gmail_compare(session_maker: SessionMaker, gmail: GmailClient, account_id: UUID) -> None:
  """When the change log doesn't reach back: what is gone is removed and labels are set right from Gmail's lists, which
  cost little, and mail that is new since is then read as older mail is."""
  read_at = utc_now()
  profile = await gmail.profile()
  folders = await gmail.folders()
  query = f"after:{int(keep_since(read_at).timestamp())}"
  # Every list is read to its end before anything is changed.
  present = await gmail.all_ids(query)
  own = [f.external_id for f in folders if f.role is None]
  labelled = {label: await gmail.all_ids(query, label=label) for label in (*ROLES, UNREAD, STARRED, *own)}
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).lock(account_id)
    if account is None:
      return
    writer = MailWriter(session, account, read_at=read_at)
    here, _ = await writer.folders.replace(account_id, folders)
    known = await writer.messages.all_external_ids_since(account_id, keep_since(read_at))
    await writer.messages.delete_external(account_id, known - present)
    rows = await writer.messages.by_external_id(account_id, known & present)
    for external_id, row in rows.items():
      await writer.gmail_labels(row, {label for label, ids in labelled.items() if external_id in ids}, here)
    account.history_id = profile.history_id
    account.backfilled_at = None
    account.backfill_cursor = None
    account.changed_at = utc_now()
  log.info("mail_compared", account_id=str(account_id), removed=len(known - present))


# When it doesn't work


async def record_failure(session_maker: SessionMaker, account_id: UUID, error: MailProviderError, *, final: bool) -> None:
  """`final`: the sign-in is refused for good, so syncing stops and the user is told once."""
  async with session_maker() as session:
    account = await MailAccountRepository.from_session(session).lock(account_id)
    if account is None:
      return
    if not final:
      account.sync_error = str(error)
      return
    if account.needs_reconnect:
      return
    account.needs_reconnect = True
    account.sync_error = str(error)
    account.changed_at = utc_now()
    session.add(
      Notification(
        user_id=account.user_id,
        title=f"Connect {account.email} again",
        body=f"{error}, so no new mail arrives in Bessel. The mail that is already here stays. This happens after a change of password.",
        link="/mail",
        kind="warning",
      )
    )
