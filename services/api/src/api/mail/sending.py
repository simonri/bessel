"""Sending what the user wrote, by their own click only.

A mail waits ten seconds in Bessel, where it can be called back, and is then sent once. Whatever breaks on the way, it
is never sent twice: Gmail is given a draft, which it sends only once, and with iCloud a connection that breaks at the
moment of sending leaves the question to the user.
"""

import mimetypes
import zlib
from collections.abc import Callable, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import datetime, timedelta
from email.utils import make_msgid
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import anyio
import structlog
from email_validator import EmailNotValidError, validate_email

from api.calendars import http as provider_http
from api.common.encryption import decrypt, decrypt_bytes, encrypt, encrypt_bytes
from api.common.utils import utc_now
from api.exceptions import ConflictError, ServiceUnavailableError, ValidationError
from api.logging import Logger
from api.mail import imap, smtp
from api.mail.gmail import GmailClient
from api.mail.html import safe_html
from api.mail.messages import Address, forward_subject, reply_subject
from api.mail.provider import Content, MailAuthError, MailProviderError, MailRefusedError, MailSetupError, MailUnsureError
from api.mail.reading import addresses, attachments_of, mail_reading_service, sender_of
from api.mail.repository import MailAccountRepository, MailFileRepository, MailMessageRepository, MailOutgoingRepository
from api.mail.schemas import MailAttachmentSchema, MailFileSchema, MailLetter, MailOutgoingSchema, MailRecipient, MailWrittenLetter
from api.mail.sync import in_mailbox
from api.mail.writing import File, Letter, Original, write
from api.models.mail import MailAccount, MailFile, MailMessage, MailOutgoing, MailProvider, OutgoingStatus
from api.models.notification import Notification
from api.models.user import User
from api.postgres import AsyncSession
from api.worker import enqueue_job

log: Logger = structlog.get_logger()

type SessionMaker = Callable[[], AbstractAsyncContextManager[AsyncSession]]

SEND_MAIL_ACTOR = "send_mail"
UNDO_SECONDS = 10
MAX_RECIPIENTS = 100
# Gmail and iCloud take about 25 MB, and files grow by a third on the way.
MAX_FILES_BYTES = 18_000_000
MAX_KEPT_BYTES = 500_000_000
# As long as someone may come back to a mail they started.
KEEP_UNSENT_FILES = timedelta(days=30)
# A provider that doesn't answer is asked again after these; then the user is told.
RETRY_AFTER = [timedelta(seconds=15), timedelta(minutes=1), timedelta(minutes=5), timedelta(minutes=15), timedelta(minutes=30)]
# Longer than a job may run, so one that is still at work is never taken for interrupted.
INTERRUPTED_AFTER = timedelta(minutes=15)
SHOWN_AFTER_SENT = timedelta(minutes=2)
KEEP_SENT = timedelta(days=1)


def _address(recipient: MailRecipient) -> Address:
  try:
    address = validate_email(recipient.address, check_deliverability=False).ascii_email
  except EmailNotValidError:
    address = None
  if address is None:
    raise ValidationError(f"Bessel can't send to {recipient.address} yet: only addresses with the letters a to z.", 422)
  return Address(recipient.name, address)


def _everyone(letter: MailLetter) -> tuple[list[Address], list[Address], list[Address]]:
  """Each address once, in the first place it was put."""
  seen: set[str] = set()
  found: list[list[Address]] = []
  for people in (letter.to, letter.cc, letter.bcc):
    group = []
    for address in map(_address, people):
      if address.address.lower() not in seen:
        seen.add(address.address.lower())
        group.append(address)
    found.append(group)
  if not seen:
    raise ValidationError("Say who it is for.", 422)
  if len(seen) > MAX_RECIPIENTS:
    raise ValidationError(f"At most {MAX_RECIPIENTS} people can get the same mail.", 422)
  return found[0], found[1], found[2]


def _local(at: datetime, timezone: str | None) -> datetime:
  try:
    return at.astimezone(ZoneInfo(timezone)) if timezone else at
  except (ZoneInfoNotFoundError, ValueError, OSError):
    return at


def _schema(outgoing: MailOutgoing, now: datetime) -> MailOutgoingSchema:
  letter = MailWrittenLetter.model_validate_json(decrypt(outgoing.encrypted_letter))
  return MailOutgoingSchema(
    **letter.model_dump(),
    id=outgoing.id,
    thread_id=outgoing.thread_id,
    status=outgoing.status,
    seconds_left=max(0, round((outgoing.send_at - now).total_seconds())) if outgoing.status == OutgoingStatus.waiting else 0,
    error=outgoing.error,
  )


class MailSendingService:
  async def create(self, session: AsyncSession, user: User, letter: MailLetter) -> MailOutgoingSchema:
    account = await MailAccountRepository.from_session(session).get_owned(letter.account_id, user.id)
    if account.needs_reconnect:
      raise ConflictError(f"Connect {account.email} again first: it was signed out.")
    to, cc, bcc = _everyone(letter)
    now = utc_now()
    messages = MailMessageRepository.from_session(session)
    answered = await messages.get_owned(letter.answers, user.id) if letter.answers else None
    if answered is not None and answered.account_id != account.id:
      raise ValidationError("An answer is sent from the mailbox the mail came to.", 422)
    passed_on = await messages.get_owned(letter.forwards, user.id) if letter.forwards else None
    if answered is not None and passed_on is not None:
      raise ValidationError("A mail is an answer or passed on, not both.", 422)
    original = answered or passed_on
    subject = letter.subject
    if subject is None:
      subject = reply_subject(answered.subject) if answered is not None else forward_subject(passed_on.subject) if passed_on is not None else ""
    uploaded = await self._uploaded(session, user.id, letter.file_ids)
    content = await mail_reading_service.content(session, original) if original is not None else None
    come_along, pictures = await self._files_of(session, passed_on, letter.forwarded_files, content) if passed_on is not None else ([], {})
    files = [File(f.name, f.content_type, decrypt_bytes(f.encrypted)) for f in uploaded] + [file for _, file in come_along]
    if sum(len(f.data) for f in [*files, *pictures.values()]) > MAX_FILES_BYTES:
      raise ValidationError(f"The files are over {MAX_FILES_BYTES // 1_000_000} MB together, which is more than a mail can hold.", 413)
    name = await messages.own_name(account)
    message_id = make_msgid(domain=account.email.rsplit("@", 1)[-1])
    source = (
      Original(
        message_id=original.message_id,
        references=original.references,
        sender=sender_of(original),
        received_at=_local(original.received_at, user.timezone),
        content=content,
        subject=original.subject,
        to=addresses(original.recipients.get("to", [])),
        cc=addresses(original.recipients.get("cc", [])),
        pictures=pictures,
      )
      if original is not None and content is not None
      else None
    )
    written = Letter(
      # Without a name to go by, Gmail fills in the one of the account.
      sender=Address(name, account.email) if name or account.provider == MailProvider.icloud else None,
      to=to,
      cc=cc,
      bcc=bcc,
      subject=subject,
      text=letter.text,
      message_id=message_id,
      written_at=_local(now, user.timezone),
      answers=source if answered is not None else None,
      forwards=source if passed_on is not None else None,
      files=files,
    )
    show_bcc = account.provider == MailProvider.google
    # Files of many MB take a while to pack, and others are waiting for an answer.
    encrypted_raw = await anyio.to_thread.run_sync(lambda: encrypt_bytes(zlib.compress(write(written, show_bcc=show_bcc), 1)))
    kept = MailWrittenLetter(
      **letter.model_copy(update={"subject": subject}).model_dump(),
      files=[MailFileSchema.model_validate(f) for f in uploaded],
      forwarded=[described for described, _ in come_along],
    )
    outgoing = await MailOutgoingRepository.from_session(session).create(
      MailOutgoing(
        account_id=account.id,
        status=OutgoingStatus.waiting,
        send_at=now + timedelta(seconds=UNDO_SECONDS),
        message_id=message_id,
        thread_id=original.thread_id if original is not None else None,
        encrypted_letter=encrypt(kept.model_dump_json()),
        encrypted_raw=encrypted_raw,
        answers_external_id=answered.external_id if answered is not None else None,
        filed=account.provider == MailProvider.google,
      ),
      flush=True,
    )
    await MailFileRepository.from_session(session).put_in(letter.file_ids, outgoing)
    enqueue_job(SEND_MAIL_ACTOR, str(outgoing.id), delay=UNDO_SECONDS * 1000)
    return _schema(outgoing, now)

  async def _uploaded(self, session: AsyncSession, user_id: UUID, file_ids: Sequence[UUID]) -> list[MailFile]:
    found = {f.id: f for f in await MailFileRepository.from_session(session).list_owned(file_ids, user_id)}
    if missing := set(file_ids) - found.keys():
      raise ValidationError(f"{len(missing)} of the files are no longer kept. Remove them and attach them again.", 422)
    return [found[i] for i in dict.fromkeys(file_ids)]

  async def _files_of(
    self, session: AsyncSession, message: MailMessage, numbers: Sequence[int], content: Content | None
  ) -> tuple[list[tuple[MailAttachmentSchema, File]], dict[str, File]]:
    """The chosen attachments of a mail that is passed on, and the pictures in its text."""
    html = safe_html(content.html) if content is not None and content.html else None
    listed = attachments_of(message, html)
    if any(not 0 <= n < len(listed) for n in numbers):
      raise ValidationError("That mail has no such attachment.", 422)
    chosen = [a for a in listed if a.number in numbers or a.content_id is not None]
    if sum(a.size for a in chosen) > 2 * MAX_FILES_BYTES:
      raise ValidationError(f"The files are over {MAX_FILES_BYTES // 1_000_000} MB together, which is more than a mail can hold.", 413)
    contents = await mail_reading_service.contents(session, message, [a.number for a in chosen])
    files = [(a, File(a.name, a.content_type, data)) for a, data in zip(chosen, contents, strict=True)]
    return [(a, f) for a, f in files if a.content_id is None], {a.content_id: f for a, f in files if a.content_id is not None}

  async def keep_file(self, session: AsyncSession, user_id: UUID, name: str, content_type: str | None, data: bytes) -> MailFile:
    files = MailFileRepository.from_session(session)
    if await files.total_size(user_id) + len(data) > MAX_KEPT_BYTES:
      raise ValidationError("Mail you haven't sent holds too many files already. Send or discard some first.", 413)
    name = name.replace("\x00", "")[-255:] or "File"
    guessed = content_type or mimetypes.guess_type(name)[0] or "application/octet-stream"
    return await files.create(
      MailFile(
        user_id=user_id,
        name=name,
        content_type=guessed if len(guessed) <= 100 else "application/octet-stream",
        size=len(data),
        encrypted=await anyio.to_thread.run_sync(encrypt_bytes, data),
      ),
      flush=True,
    )

  async def shown(self, session: AsyncSession, user_id: UUID) -> list[MailOutgoingSchema]:
    now = utc_now()
    return [_schema(o, now) for o in await MailOutgoingRepository.from_session(session).list_shown(user_id, now - SHOWN_AFTER_SENT)]

  async def take_back(self, session: AsyncSession, user_id: UUID, outgoing_id: UUID) -> None:
    outgoing = await MailOutgoingRepository.from_session(session).lock_owned(outgoing_id, user_id)
    if outgoing.status in (OutgoingStatus.sending, OutgoingStatus.sent):
      raise ConflictError("Too late: it has been sent.")
    if outgoing.draft_id is not None:
      await self._withdraw(session, outgoing, outgoing.draft_id)
    await MailOutgoingRepository.from_session(session).delete(outgoing, flush=True)

  async def _withdraw(self, session: AsyncSession, outgoing: MailOutgoing, draft_id: str) -> None:
    """Takes back the draft Gmail was given by an attempt that got no answer: it may have gone out all the same."""
    account = await MailAccountRepository.from_session(session).get_by_id(outgoing.account_id)
    if account is None:
      return
    try:
      async with provider_http.client() as http:
        gmail = GmailClient(http, decrypt(account.encrypted_credentials))
        gone = not await gmail.delete_draft(draft_id) and await gmail.was_sent(outgoing.message_id)
    except MailProviderError as error:
      if outgoing.status == OutgoingStatus.waiting:
        raise ServiceUnavailableError(f"{error}, so Bessel can't tell whether it has been sent. Try again in a moment.") from error
      return
    if gone and outgoing.status == OutgoingStatus.waiting:
      raise ConflictError("Too late: it has been sent.")


# In the worker


@dataclass(frozen=True)
class _Job:
  id: UUID
  account_id: UUID
  provider: MailProvider
  email: str
  username: str
  secret: str
  raw: bytes
  recipients: Sequence[str]
  message_id: str
  answers_external_id: str | None
  draft_id: str | None


def _job(outgoing: MailOutgoing, account: MailAccount) -> _Job:
  letter = MailLetter.model_validate_json(decrypt(outgoing.encrypted_letter))
  return _Job(
    id=outgoing.id,
    account_id=account.id,
    provider=account.provider,
    email=account.email,
    username=account.username,
    secret=decrypt(account.encrypted_credentials),
    raw=zlib.decompress(decrypt_bytes(outgoing.encrypted_raw)),
    recipients=[a.address for group in _everyone(letter) for a in group],
    message_id=outgoing.message_id,
    answers_external_id=outgoing.answers_external_id,
    draft_id=outgoing.draft_id,
  )


@dataclass(frozen=True)
class SendResult:
  # The mailbox to look into, now that there is something new in Sent.
  sent_from: UUID | None = None
  # Seconds until the next attempt.
  again_in: int | None = None


async def send_mail(session_maker: SessionMaker, outgoing_id: UUID) -> SendResult:
  now = utc_now()
  async with session_maker() as session:
    outgoing = await MailOutgoingRepository.from_session(session).lock(outgoing_id)
    # Called back, sent already, or put off until later.
    if outgoing is None or outgoing.status != OutgoingStatus.waiting or outgoing.send_at > now + timedelta(seconds=1):
      return SendResult()
    account = await MailAccountRepository.from_session(session).get_by_id(outgoing.account_id)
    if account is None:
      return SendResult()
    job = _job(outgoing, account)
    outgoing.status, outgoing.started_at, outgoing.attempts, outgoing.error = OutgoingStatus.sending, now, outgoing.attempts + 1, None
    attempts = outgoing.attempts
  try:
    if job.provider == MailProvider.google:
      await _send_gmail(session_maker, job)
    else:
      await in_mailbox(lambda: smtp.send(job.username, job.secret, job.email, job.recipients, job.raw))
  except MailUnsureError as error:
    await _settle(session_maker, job, OutgoingStatus.unsure, str(error))
    return SendResult()
  except (MailAuthError, MailRefusedError, MailSetupError) as error:
    await _settle(session_maker, job, OutgoingStatus.failed, str(error))
    return SendResult()
  except MailProviderError as error:
    log.warning("mail_send_failed", outgoing_id=str(outgoing_id), attempts=attempts, exc_info=True)
    if attempts > len(RETRY_AFTER):
      # Once Gmail has the draft, no answer may mean that it was sent.
      async with session_maker() as session:
        row = await MailOutgoingRepository.from_session(session).get_by_id(outgoing_id)
        given = row is not None and row.draft_id is not None
      await _settle(session_maker, job, OutgoingStatus.unsure if given else OutgoingStatus.failed, str(error))
      return SendResult()
    wait = RETRY_AFTER[attempts - 1]
    async with session_maker() as session:
      if (outgoing := await MailOutgoingRepository.from_session(session).lock(outgoing_id)) is not None:
        outgoing.status, outgoing.send_at, outgoing.error = OutgoingStatus.waiting, utc_now() + wait, str(error)
    return SendResult(again_in=int(wait.total_seconds()))
  await _settle(session_maker, job, OutgoingStatus.sent)
  if job.provider == MailProvider.icloud:
    await file_sent(session_maker, outgoing_id)
  return SendResult(sent_from=job.account_id)


async def _send_gmail(session_maker: SessionMaker, job: _Job) -> None:
  async with provider_http.client() as http:
    gmail = GmailClient(http, job.secret)
    draft_id = job.draft_id
    if draft_id is None:
      thread = await gmail.thread_ref(job.answers_external_id) if job.answers_external_id else None
      draft_id = await gmail.create_draft(job.raw, thread)
      async with session_maker() as session:
        if (outgoing := await MailOutgoingRepository.from_session(session).lock(job.id)) is not None:
          outgoing.draft_id = draft_id
    if await gmail.send_draft(draft_id):
      return
    # The draft is gone: sent by an attempt whose answer was lost, or deleted in Gmail.
    if not await gmail.was_sent(job.message_id):
      raise MailUnsureError("Gmail no longer has it among the drafts, nor in Sent")


async def _settle(session_maker: SessionMaker, job: _Job, status: OutgoingStatus, error: str | None = None) -> None:
  async with session_maker() as session:
    outgoing = await MailOutgoingRepository.from_session(session).lock(job.id)
    if outgoing is None:
      return
    outgoing.status, outgoing.error = status, error
    if status == OutgoingStatus.sent:
      outgoing.sent_at = utc_now()
      return
    account = await MailAccountRepository.from_session(session).get_by_id(outgoing.account_id)
    if account is None:
      return
    subject = MailLetter.model_validate_json(decrypt(outgoing.encrypted_letter)).subject or "without a subject"
    session.add(
      Notification(
        user_id=account.user_id,
        title="Did your mail get sent?" if status == OutgoingStatus.unsure else "Your mail wasn't sent",
        body=f"{subject}: {error}. "
        + (
          "Look in Sent before you send it again; Bessel won't do it by itself."
          if status == OutgoingStatus.unsure
          else "It is still in Mail, to change or send again."
        ),
        link="/mail",
        kind="warning",
      )
    )


async def file_sent(session_maker: SessionMaker, outgoing_id: UUID) -> None:
  """The copy in iCloud's Sent. The mail itself has gone, so a failure here is only tried again."""
  async with session_maker() as session:
    outgoing = await MailOutgoingRepository.from_session(session).get_by_id(outgoing_id)
    account = await MailAccountRepository.from_session(session).get_by_id(outgoing.account_id) if outgoing is not None else None
    if outgoing is None or account is None:
      return
    job = _job(outgoing, account)

  def file() -> None:
    with imap.signed_in(job.username, job.secret) as box:
      box.file_sent(job.raw, job.message_id)

  try:
    await in_mailbox(file)
  except MailProviderError:
    log.warning("mail_not_filed", outgoing_id=str(outgoing_id), exc_info=True)
    return
  async with session_maker() as session:
    if (outgoing := await MailOutgoingRepository.from_session(session).lock(outgoing_id)) is not None:
      outgoing.filed = True


async def recover(session_maker: SessionMaker) -> list[UUID]:
  """After a restart: what should be sent now, what was cut off, and copies still missing from Sent."""
  now = utc_now()
  async with session_maker() as session:
    outgoing = MailOutgoingRepository.from_session(session)
    interrupted = await outgoing.list_interrupted(now - INTERRUPTED_AFTER)
    unfiled = await outgoing.list_unfiled(now - KEEP_SENT)
  for outgoing_id in interrupted:
    async with session_maker() as session:
      row = await MailOutgoingRepository.from_session(session).lock(outgoing_id)
      account = await MailAccountRepository.from_session(session).get_by_id(row.account_id) if row is not None else None
      if row is None or account is None or row.status != OutgoingStatus.sending:
        continue
      if account.provider == MailProvider.google:
        # Gmail sends the draft once, whatever happened to the last attempt.
        row.status = OutgoingStatus.waiting
        continue
      job = _job(row, account)
    await _settle(session_maker, job, OutgoingStatus.unsure, "Bessel was interrupted while sending it")
  for outgoing_id in unfiled:
    await file_sent(session_maker, outgoing_id)
  async with session_maker() as session:
    return await MailOutgoingRepository.from_session(session).list_overdue(now)


mail_sending_service = MailSendingService()
