"""Lists, conversations, search and attachments: from the copy where it has them, otherwise from the provider."""

import asyncio
import base64
import binascii
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from functools import partial
from html import escape
from uuid import UUID

import structlog

from api.calendars import http as provider_http
from api.common.encryption import InvalidToken, decrypt
from api.common.utils import utc_now
from api.exceptions import ResourceNotFound, ServiceUnavailableError, ValidationError
from api.logging import Logger
from api.mail import imap
from api.mail.apply import MailWriter
from api.mail.gmail import ARCHIVE, UNREAD, GmailClient
from api.mail.html import has_remote_pictures, safe_html
from api.mail.imap import WITHOUT_TEXT
from api.mail.messages import Address, answer_recipients
from api.mail.provider import Content, MailProviderError, RemoteFolder, RemoteMessage
from api.mail.repository import MailAccountRepository, MailFolderRepository, MailMessageRepository, ThreadRow
from api.mail.schemas import (
  MailAttachmentSchema,
  MailMessageSchema,
  MailOlderResponse,
  MailPersonSchema,
  MailSearchResponse,
  MailThreadDetailSchema,
  MailThreadListResponse,
  MailThreadSchema,
)
from api.mail.store import keep_since, unpack
from api.mail.sync import in_mailbox
from api.models.mail import FolderRole, MailAccount, MailFolder, MailMessage, MailProvider
from api.postgres import AsyncSession

log: Logger = structlog.get_logger()

PAGE = 50
OLDER_PIECE = 40
SEARCH_PIECE = 40
SEARCH_PER_FOLDER = 15
SEARCH_CONNECTIONS = 4
MAX_THREAD_MESSAGES = 200

type Placed = dict[UUID, list[tuple[MailFolder, int | None]]]


def _cursor(row: ThreadRow) -> str:
  return base64.urlsafe_b64encode(f"{row.last_at.isoformat()}|{row.thread_id}".encode()).decode()


def _after(cursor: str) -> tuple[datetime, UUID]:
  try:
    at, _, thread_id = base64.urlsafe_b64decode(cursor.encode()).decode().partition("|")
    parsed = datetime.fromisoformat(at)
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC), UUID(thread_id)
  except (ValueError, binascii.Error) as error:
    raise ValidationError("That page doesn't exist", status_code=422) from error


def _people(people: Sequence[dict[str, str | None]]) -> list[MailPersonSchema]:
  return [MailPersonSchema(name=p.get("name"), address=p.get("address") or "") for p in people]


def addresses(people: Sequence[dict[str, str | None]]) -> list[Address]:
  return [Address(p.get("name"), p["address"].lower()) for p in people if p.get("address")]


def sender_of(message: MailMessage) -> Address | None:
  return Address(message.sender_name, message.sender_address.lower()) if message.sender_address else None


def _sender(message: MailMessage) -> MailPersonSchema | None:
  return MailPersonSchema(name=message.sender_name, address=message.sender_address) if message.sender_address else None


def _roles(message: MailMessage, placed: Placed) -> set[FolderRole | None]:
  return {folder.role for folder, _ in placed.get(message.id, [])}


def _shown(messages: Sequence[MailMessage], placed: Placed) -> list[MailMessage]:
  """A conversation without what was thrown away, unless all of it was, and with a mail that lies in two folders (sent
  to oneself) only once."""
  kept = [m for m in messages if not _roles(m, placed) & WITHOUT_TEXT] or list(messages)
  found: dict[str, MailMessage] = {}
  for message in kept:
    found.setdefault(message.message_id or str(message.id), message)
  return list(found.values())


def _snippet(message: MailMessage) -> str | None:
  if message.encrypted_snippet is None:
    return None
  try:
    return decrypt(message.encrypted_snippet)
  except InvalidToken:
    return None


class MailReadingService:
  async def _threads(self, session: AsyncSession, user_id: UUID, rows: Sequence[ThreadRow], role: FolderRole | None = None) -> list[MailThreadSchema]:
    messages = MailMessageRepository.from_session(session)
    everything = await messages.in_threads(user_id, [r.thread_id for r in rows])
    placed = await messages.folders_of([m.id for m in everything])
    by_thread: dict[UUID, list[MailMessage]] = {}
    for message in everything:
      by_thread.setdefault(message.thread_id, []).append(message)
    found = []
    for row in rows:
      own = by_thread[row.thread_id]
      # In a folder of thrown away mail the row is about that mail, not about the rest of the conversation.
      shown = [m for m in own if role in _roles(m, placed)] if role in WITHOUT_TEXT else _shown(own, placed)
      latest = shown[-1]
      if role in (FolderRole.sent, FolderRole.drafts):
        people = _people((next((m for m in reversed(shown) if role in _roles(m, placed)), latest)).recipients.get("to", []))
      else:
        people = [p for m in shown if FolderRole.drafts not in _roles(m, placed) and (p := _sender(m)) is not None]
      unique = list({p.address: p for p in people}.values())
      found.append(
        MailThreadSchema(
          id=row.thread_id,
          account_id=row.account_id,
          subject=shown[0].subject or latest.subject,
          people=unique,
          snippet=_snippet(latest),
          last_at=row.last_at,
          message_count=len(shown),
          unread=any(m.unread for m in shown),
          flagged=any(m.flagged for m in shown),
          has_attachments=any(a.get("content_id") is None for m in shown for a in m.attachments),
        )
      )
    return found

  async def list_threads(
    self,
    session: AsyncSession,
    user_id: UUID,
    *,
    role: FolderRole | None,
    folder_id: UUID | None,
    account_id: UUID | None,
    search: str | None,
    unread: bool,
    people: bool,
    cursor: str | None,
  ) -> MailThreadListResponse:
    rows = await MailMessageRepository.from_session(session).list_threads(
      user_id,
      role=role,
      folder_id=folder_id,
      account_id=account_id,
      search=search,
      unread=unread,
      people=people,
      after=_after(cursor) if cursor else None,
      limit=PAGE + 1,
    )
    page = rows[:PAGE]
    if folder_id is not None and role is None:
      folder = await MailFolderRepository.from_session(session).get_by_id(folder_id)
      role = folder.role if folder is not None else None
    return MailThreadListResponse(threads=await self._threads(session, user_id, page, role), next_cursor=_cursor(page[-1]) if len(rows) > PAGE else None)

  async def thread(self, session: AsyncSession, user_id: UUID, thread_id: UUID) -> MailThreadDetailSchema:
    messages = MailMessageRepository.from_session(session)
    everything = await messages.in_threads(user_id, [thread_id])
    if not everything:
      raise ResourceNotFound("That mail is no longer here")
    placed = await messages.folders_of([m.id for m in everything])
    shown = _shown(everything, placed)[-MAX_THREAD_MESSAGES:]
    bodies = {i: content for i, encrypted in (await messages.bodies([m.id for m in shown])).items() if (content := unpack(encrypted)) is not None}
    missing = await self._fetch(session, [m for m in shown if m.id not in bodies], placed, bodies)
    account = await MailAccountRepository.from_session(session).get_owned(shown[-1].account_id, user_id)
    own = frozenset({account.email.lower(), account.username.lower()})
    return MailThreadDetailSchema(
      id=thread_id,
      account_id=shown[-1].account_id,
      subject=shown[0].subject or shown[-1].subject,
      roles=sorted({role for m in shown for role in _roles(m, placed) if role is not None}),
      messages=[self._message(m, bodies.get(m.id), placed, missing.get(m.id), own) for m in shown],
    )

  def _message(self, message: MailMessage, content: Content | None, placed: Placed, missing: str | None, own: frozenset[str]) -> MailMessageSchema:
    answered, others = answer_recipients(sender_of(message), *(addresses(message.recipients.get(kind, [])) for kind in ("to", "cc", "reply_to")), own)
    html = safe_html(content.html) if content is not None and content.html else None
    return MailMessageSchema(
      id=message.id,
      sender=_sender(message),
      to=_people(message.recipients.get("to", [])),
      cc=_people(message.recipients.get("cc", [])),
      received_at=message.received_at,
      unread=message.unread,
      draft=FolderRole.drafts in _roles(message, placed),
      junk=FolderRole.junk in _roles(message, placed),
      text=content.text if content is not None else "",
      html=html,
      has_remote_pictures=html is not None and has_remote_pictures(html),
      attachments=attachments_of(message, html),
      missing=missing,
      reply_to=[MailPersonSchema(name=a.name, address=a.address) for a in answered],
      reply_all_cc=[MailPersonSchema(name=a.name, address=a.address) for a in others],
    )

  async def content(self, session: AsyncSession, message: MailMessage) -> Content:
    """The text of one message, for an answer to quote or to pass on."""
    messages = MailMessageRepository.from_session(session)
    bodies = {i: found for i, encrypted in (await messages.bodies([message.id])).items() if (found := unpack(encrypted)) is not None}
    if message.id not in bodies:
      missing = await self._fetch(session, [message], await messages.folders_of([message.id]), bodies)
      if message.id in missing:
        raise ServiceUnavailableError(f"Couldn't read the original mail. {missing[message.id]}")
    return bodies[message.id]

  async def _fetch(self, session: AsyncSession, wanted: Sequence[MailMessage], placed: Placed, bodies: dict[UUID, Content]) -> dict[UUID, str]:
    """Adds the texts that aren't kept, read from the provider now; returns why, for those that couldn't be."""
    failed: dict[UUID, str] = {}
    accounts = {i: await MailAccountRepository.from_session(session).get_by_id(i) for i in {m.account_id for m in wanted}}
    for account_id, account in accounts.items():
      own = [m for m in wanted if m.account_id == account_id]
      if account is None:
        continue
      try:
        found = await (self._fetch_gmail if account.provider == MailProvider.google else self._fetch_icloud)(account, own, placed)
      except MailProviderError as error:
        failed |= {m.id: f"{error}. Try again in a moment." for m in own}
        continue
      writer = MailWriter(session, account, read_at=utc_now())
      for message in own:
        remote = found.get(message.id)
        if remote is None or remote.content is None:
          failed[message.id] = "This mail is no longer in the mailbox."
          continue
        bodies[message.id] = remote.content
        await writer.keep_text(message, remote, [folder for folder, _ in placed.get(message.id, [])], keep_since())
    return failed

  async def _fetch_gmail(self, account: MailAccount, wanted: Sequence[MailMessage], _: Placed) -> dict[UUID, RemoteMessage]:
    async with provider_http.client() as http:
      found = await GmailClient(http, decrypt(account.encrypted_credentials)).messages([m.external_id for m in wanted if m.external_id])
    by_id = {m.external_id: m for m in found}
    return {m.id: by_id[m.external_id] for m in wanted if m.external_id in by_id}

  async def _fetch_icloud(self, account: MailAccount, wanted: Sequence[MailMessage], placed: Placed) -> dict[UUID, RemoteMessage]:
    places: dict[UUID, tuple[MailFolder, dict[int, UUID]]] = {}
    for message in wanted:
      for folder, uid in placed.get(message.id, [])[:1]:
        if uid is not None:
          places.setdefault(folder.id, (folder, {}))[1][uid] = message.id
    username, password = account.username, decrypt(account.encrypted_credentials)

    def read() -> dict[UUID, RemoteMessage]:
      found: dict[UUID, RemoteMessage] = {}
      with imap.signed_in(username, password) as box:
        for folder, ids in places.values():
          found |= {ids[m.uid]: m for m in box.read(_remote(folder), folder.uid_validity, list(ids)) if m.uid is not None}
      return found

    return await in_mailbox(read)

  async def attachment(self, session: AsyncSession, user_id: UUID, message_id: UUID, number: int) -> tuple[str, str, bytes]:
    """Its name, type and content."""
    messages = MailMessageRepository.from_session(session)
    message = await messages.get_owned(message_id, user_id)
    if not 0 <= number < len(message.attachments):
      raise ResourceNotFound("That attachment doesn't exist")
    [data] = await self.contents(session, message, [number])
    part = message.attachments[number]
    return part.get("name") or _unnamed(part["content_type"]), part["content_type"], data

  async def contents(self, session: AsyncSession, message: MailMessage, numbers: Sequence[int]) -> list[bytes]:
    """What is in these attachments, read from the provider in one go."""
    if not numbers:
      return []
    messages = MailMessageRepository.from_session(session)
    parts = [message.attachments[number] for number in numbers]
    account = await MailAccountRepository.from_session(session).get_by_id(message.account_id)
    if account is None:
      raise ResourceNotFound("That mail is no longer in the mailbox")
    secret = decrypt(account.encrypted_credentials)
    try:
      if account.provider == MailProvider.google:
        async with provider_http.client() as http:
          gmail = GmailClient(http, secret)
          found = [await gmail.attachment(message.external_id or "", part["section"]) for part in parts]
      else:
        [(folder, uid), *_] = (await messages.folders_of([message.id])).get(message.id) or [(None, None)]
        if folder is None or uid is None:
          raise ResourceNotFound("That mail is no longer in the mailbox")

        def read() -> list[bytes | None]:
          with imap.signed_in(account.username, secret) as box:
            return [box.attachment(folder.external_id, folder.uid_validity, uid, part["section"], part.get("encoding")) for part in parts]

        found = await in_mailbox(read)
    except MailProviderError as error:
      raise ServiceUnavailableError(f"{error}. Try again in a moment.") from error
    kept = [data for data in found if data is not None]
    if len(kept) < len(parts):
      raise ResourceNotFound("That mail is no longer in the mailbox")
    return kept

  async def mark(self, session: AsyncSession, user_id: UUID, thread_id: UUID, *, unread: bool) -> None:
    """At the provider first, so a mail that looks read here is read everywhere."""
    messages = MailMessageRepository.from_session(session)
    everything = await messages.in_threads(user_id, [thread_id])
    if not everything:
      raise ResourceNotFound("That mail is no longer here")
    placed = await messages.folders_of([m.id for m in everything])
    # Made unread, a conversation starts at its latest mail; the ones before it have been read.
    received = [m for m in everything if not _roles(m, placed) & {FolderRole.sent, FolderRole.drafts}] or list(everything)
    changing = [m for m in (received[-1:] if unread else everything) if m.unread != unread]
    if not changing:
      return
    account = await MailAccountRepository.from_session(session).get_owned(changing[0].account_id, user_id)
    secret = decrypt(account.encrypted_credentials)
    try:
      if account.provider == MailProvider.google:
        async with provider_http.client() as http:
          await GmailClient(http, secret).change_labels(
            [m.external_id for m in changing if m.external_id], **{"add" if unread else "remove": frozenset({UNREAD})}
          )
      else:
        by_folder: dict[UUID, tuple[MailFolder, list[int]]] = {}
        for message in changing:
          for folder, uid in placed.get(message.id, []):
            if uid is not None:
              by_folder.setdefault(folder.id, (folder, []))[1].append(uid)

        def store() -> None:
          with imap.signed_in(account.username, secret) as box:
            for folder, uids in by_folder.values():
              box.mark_seen(folder.external_id, folder.uid_validity, uids, unread=unread)

        await in_mailbox(store)
    except MailProviderError as error:
      raise ServiceUnavailableError(f"{error}. The mail is as it was.") from error
    now = utc_now()
    for message in changing:
      message.unread, message.marked_at = unread, now
      if message.external_id is not None:
        message.labels = sorted({*message.labels, UNREAD} if unread else {*message.labels} - {UNREAD})
    account.changed_at = now
    await session.flush()

  async def search(self, session: AsyncSession, user_id: UUID, words: str) -> MailSearchResponse:
    """The provider looks through the texts, also of mail that isn't copied; subjects and senders are looked through here."""
    messages = MailMessageRepository.from_session(session)
    found: set[UUID] = set()
    failed: list[str] = []
    for account in await MailAccountRepository.from_session(session).list_for_user(user_id):
      try:
        found |= await (self._search_gmail if account.provider == MailProvider.google else self._search_icloud)(session, account, words)
      except MailProviderError:
        log.warning("mail_search_failed", account_id=str(account.id), exc_info=True)
        failed.append(account.email)
    rows = {r.thread_id: r for r in await messages.list_threads(user_id, search=words, limit=PAGE)}
    if found:
      rows |= {r.thread_id: r for r in await messages.list_threads(user_id, message_ids=list(found), limit=PAGE)}
    ordered = sorted(rows.values(), key=lambda r: r.last_at, reverse=True)[:PAGE]
    return MailSearchResponse(threads=await self._threads(session, user_id, ordered), failed=failed)

  async def _search_gmail(self, session: AsyncSession, account: MailAccount, words: str) -> set[UUID]:
    messages = MailMessageRepository.from_session(session)
    read_at = utc_now()
    async with provider_http.client() as http:
      gmail = GmailClient(http, decrypt(account.encrypted_credentials))
      ids, _ = await gmail.list_ids(f"{words} -in:spam -in:trash", limit=SEARCH_PIECE)
      have = await messages.known_external_ids(account.id, ids)
      new = await gmail.messages([i for i in ids if i not in have], headers_only=True)
    await self._add(session, account, new, read_at)
    return {m.id for m in (await messages.by_external_id(account.id, ids)).values()}

  async def _search_icloud(self, session: AsyncSession, account: MailAccount, words: str) -> set[UUID]:
    messages, folders = MailMessageRepository.from_session(session), MailFolderRepository.from_session(session)
    known = await folders.uids(account.id)
    where = [f for f in await folders.list_for_account(account.id) if f.role not in WITHOUT_TEXT and f.uid_validity is not None]
    username, password = account.username, decrypt(account.encrypted_credentials)
    read_at = utc_now()

    def look(part: Sequence[MailFolder]) -> tuple[dict[UUID, list[int]], list[RemoteMessage]]:
      hits: dict[UUID, list[int]] = {}
      new: list[RemoteMessage] = []
      with imap.signed_in(username, password) as box:
        for folder in part:
          hits[folder.id] = box.matching(_remote(folder), words, SEARCH_PER_FOLDER)
          fresh = [uid for uid in hits[folder.id] if uid not in known.get(folder.id, set())]
          new += box.messages(_remote(folder), fresh) if fresh else []
      return hits, new

    # iCloud searches one folder at a time and takes half a second for each, so a few are gone through side by side.
    parts = [part for i in range(SEARCH_CONNECTIONS) if (part := where[i::SEARCH_CONNECTIONS])]
    answers = await asyncio.gather(*(in_mailbox(partial(look, part)) for part in parts))
    hits = {folder_id: uids for found, _ in answers for folder_id, uids in found.items()}
    new = [message for _, messages_found in answers for message in messages_found]
    await self._add(session, account, new, read_at)
    return {m.id for folder_id, uids in hits.items() if uids for m in (await messages.by_uid(folder_id, uids)).values()}

  async def _add(self, session: AsyncSession, account: MailAccount, new: Sequence[RemoteMessage], read_at: datetime) -> None:
    if new and await MailAccountRepository.from_session(session).lock(account.id) is not None:
      await MailWriter(session, account, read_at=read_at).add_new(new)

  async def older(self, session: AsyncSession, user_id: UUID, *, role: FolderRole | None, folder_id: UUID | None, account_id: UUID | None) -> MailOlderResponse:
    """The next mail back in a folder, past the year that is copied. What a search has brought in from further back is
    passed over, never taken for how far back the folder has been read."""
    folders = MailFolderRepository.from_session(session)
    added, more, failed = 0, False, []
    for account in await MailAccountRepository.from_session(session).list_for_user(user_id):
      if account_id is not None and account.id != account_id:
        continue
      for folder in await folders.list_for_account(account.id):
        if folder.id != folder_id if folder_id is not None else folder.role != role or role is None:
          continue
        read_at = utc_now()
        known = (await folders.uids(account.id)).get(folder.id, set())
        try:
          new, rest = await (
            self._older_gmail(session, account, folder) if account.provider == MailProvider.google else self._older_icloud(account, folder, known)
          )
        except MailProviderError:
          log.warning("mail_older_failed", account_id=str(account.id), exc_info=True)
          failed.append(account.email)
          continue
        await self._add(session, account, new, read_at)
        added += len(new)
        more |= rest
    return MailOlderResponse(added=added, more=more, failed=failed)

  async def _older_gmail(self, session: AsyncSession, account: MailAccount, folder: MailFolder) -> tuple[list[RemoteMessage], bool]:
    messages = MailMessageRepository.from_session(session)
    async with provider_http.client() as http:
      gmail = GmailClient(http, decrypt(account.encrypted_credentials))
      archived = folder.external_id == ARCHIVE
      query = f"before:{int(_older_than().timestamp())}" + (" -in:inbox -in:sent -in:drafts -in:spam -in:trash" if archived else "")
      new: list[str] = []
      page: str | None = None
      while len(new) <= OLDER_PIECE:
        ids, page = await gmail.list_ids(query, label=None if archived else folder.external_id, page=page)
        have = await messages.known_external_ids(account.id, ids)
        new += [i for i in ids if i not in have]
        if page is None:
          break
      return await gmail.messages(new[:OLDER_PIECE], headers_only=True), len(new) > OLDER_PIECE

  async def _older_icloud(self, account: MailAccount, folder: MailFolder, known: set[int]) -> tuple[list[RemoteMessage], bool]:
    username, password = account.username, decrypt(account.encrypted_credentials)

    def read() -> tuple[list[RemoteMessage], bool]:
      with imap.signed_in(username, password) as box:
        return box.before(_remote(folder), _older_than().date(), known, OLDER_PIECE)

    return await in_mailbox(read)


def attachments_of(message: MailMessage, html: str | None) -> list[MailAttachmentSchema]:
  """`html`: the text as it is shown. A picture that is in it isn't a file of its own."""
  return [
    MailAttachmentSchema(
      number=number,
      name=a.get("name") or _unnamed(a["content_type"]),
      content_type=a["content_type"],
      size=a["size"],
      content_id=a["content_id"] if a.get("content_id") and html is not None and f'"cid:{escape(a["content_id"])}"' in html else None,
    )
    for number, a in enumerate(message.attachments)
  ]


def _older_than() -> datetime:
  """Where the copied year begins, and a little into it: what was on the edge may have been left out."""
  return keep_since() + timedelta(days=2)


def _remote(folder: MailFolder) -> RemoteFolder:
  return RemoteFolder(folder.external_id, folder.name, folder.role)


def _unnamed(content_type: str) -> str:
  return {"message/rfc822": "Forwarded mail.eml", "text/calendar": "Invitation.ics"}.get(content_type, "Attachment")


mail_reading_service = MailReadingService()
