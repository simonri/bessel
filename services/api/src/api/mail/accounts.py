"""Connecting and disconnecting mailboxes."""

import json
import re
from collections.abc import Sequence
from datetime import timedelta
from uuid import UUID

import httpx
import structlog

from api.calendars import http as provider_http
from api.calendars.google import GoogleCalendarClient, authorize_url
from api.calendars.providers import ProviderAuthError
from api.calendars.repository import CalendarAccountRepository
from api.common.encryption import InvalidToken, decrypt, encrypt
from api.common.utils import utc_now
from api.exceptions import ServiceUnavailableError, ValidationError
from api.logging import Logger
from api.mail import imap
from api.mail.detect import Detected, detect
from api.mail.gmail import MAIL_SCOPE, SCOPES, GmailClient
from api.mail.provider import MailAuthError, MailProviderError, MailSetupError
from api.mail.repository import MailAccountRepository, MailFolderRepository, MailMessageRepository
from api.mail.schemas import MailAccountSchema, MailDetectResponse, MailFolderSchema
from api.mail.sync import in_mailbox
from api.mail.tasks import SYNC_MAIL_ACTOR
from api.models.calendar_account import CalendarAccount, CalendarProvider
from api.models.mail import MailAccount, MailProvider
from api.postgres import AsyncSession
from api.settings import settings
from api.worker import enqueue_job

log: Logger = structlog.get_logger()

STATE_TTL_SECONDS = 600
# In front of the state, so the page Google returns to knows it was the mail that was being connected.
STATE_PREFIX = "mail~"
# A single failed check is no news; this long without one is.
SILENT_BEFORE_SHOWN = timedelta(minutes=10)
_APP_PASSWORD = re.compile(r"[a-z]{16}")
APPLE_REFUSED = "iCloud didn't accept that app-specific password. Create a new one and paste it here, all 16 letters."


def app_password(value: str) -> str:
  """Apple's app-specific passwords are 16 letters, shown in fours. Anything else, like the ordinary password, is never sent."""
  letters = re.sub(r"[\s-]", "", value).lower()
  if not _APP_PASSWORD.fullmatch(letters):
    raise ValidationError(
      "That isn't an app-specific password: those are 16 letters, like abcd-efgh-ijkl-mnop. Your ordinary Apple password doesn't work here.",
      status_code=422,
    )
  return "-".join(letters[i : i + 4] for i in range(0, 16, 4))


async def _calendar_account(session: AsyncSession, user_id: UUID, email: str, detected: Detected) -> CalendarAccount | None:
  """The iCloud calendar whose password opens this mailbox. On a domain of one's own it can't be told by the address."""
  accounts = [a for a in await CalendarAccountRepository.from_session(session).list_for_user(user_id) if a.provider == CalendarProvider.icloud]
  same = next((a for a in accounts if a.email.lower() == email.lower()), None)
  return same or (accounts[0] if detected.own_domain and len(accounts) == 1 else None)


class MailAccountService:
  async def detect(self, session: AsyncSession, user_id: UUID, email: str) -> MailDetectResponse:
    found = await detect(email)
    accounts = await MailAccountRepository.from_session(session).list_for_user(user_id)
    reuses = found.provider == MailProvider.icloud and await _calendar_account(session, user_id, email, found) is not None
    return MailDetectResponse(
      provider=found.provider,
      name=found.name,
      connected=any(a.email.lower() == email.lower() and not a.needs_reconnect for a in accounts),
      reuses_calendar=reuses,
      needs_apple_address=found.provider == MailProvider.icloud and found.own_domain and not reuses,
    )

  def google_url(self, user_id: UUID, email: str | None) -> str:
    if not settings.GOOGLE_OAUTH_CLIENT_ID or not settings.GOOGLE_OAUTH_CLIENT_SECRET:
      raise ServiceUnavailableError("Google isn't configured on this server")
    state = STATE_PREFIX + encrypt(json.dumps({"mail_user_id": str(user_id)}))
    # Only mail, in a sign-in of its own: a change of password ends every sign-in that covers mail, and the calendar
    # shouldn't stop with it.
    return authorize_url(state, scopes=SCOPES, login_hint=email, include_granted=False)

  async def connect_google(self, session: AsyncSession, user_id: UUID, *, code: str, state: str) -> MailAccount:
    try:
      started_by = UUID(json.loads(decrypt(state.removeprefix(STATE_PREFIX), ttl=STATE_TTL_SECONDS))["mail_user_id"])
    except (InvalidToken, ValueError, KeyError) as error:
      raise ValidationError("This sign-in link has expired. Start again from Bessel.") from error
    if started_by != user_id:
      raise ValidationError("This sign-in was started from a different Bessel account. Start again from Bessel.")
    try:
      async with provider_http.client() as http:
        google = GoogleCalendarClient(http)
        grant = await google.exchange_code(code)
        if MAIL_SCOPE not in grant.scopes:
          raise ValidationError("Google didn't let Bessel read the mail. Connect again and tick the box for Gmail.")
        if grant.refresh_token is None:
          raise ValidationError("Google didn't grant lasting access. Remove Bessel at myaccount.google.com/permissions and try again.")
        email = (await GmailClient(http, grant.refresh_token).profile()).email
    except (httpx.HTTPError, ProviderAuthError) as error:
      log.warning("mail_google_connect_failed", exc_info=True)
      raise ServiceUnavailableError("Google couldn't complete the sign-in. Try again from Bessel.", status_code=502) from error
    except MailSetupError as error:
      raise ServiceUnavailableError(str(error)) from error
    except MailProviderError as error:
      log.warning("mail_google_connect_failed", exc_info=True)
      raise ServiceUnavailableError(f"{error}. Try again from Bessel.", status_code=502) from error
    return await self._connected(session, user_id, MailProvider.google, email, email, grant.refresh_token)

  async def connect_icloud(self, session: AsyncSession, user_id: UUID, *, email: str, apple_address: str | None, password: str | None) -> MailAccount:
    username = apple_address or email
    if password is None:
      calendar = await _calendar_account(session, user_id, email, await detect(email))
      if calendar is None:
        raise ValidationError("iCloud needs an app-specific password.", status_code=422)
      username, secret = calendar.email, decrypt(calendar.encrypted_credentials)
    else:
      secret = app_password(password)

    def look() -> None:
      with imap.signed_in(username, secret) as box:
        box.roles()

    try:
      await in_mailbox(look)
    except MailAuthError as error:
      raise ValidationError(
        APPLE_REFUSED if password else "The password your calendar uses doesn't open the mail. Create an app-specific password for it.", 422
      ) from error
    except MailProviderError as error:
      raise ServiceUnavailableError("iCloud Mail didn't answer. Try again in a moment.") from error
    return await self._connected(session, user_id, MailProvider.icloud, email, username, secret)

  async def _connected(self, session: AsyncSession, user_id: UUID, provider: MailProvider, email: str, username: str, secret: str) -> MailAccount:
    accounts = MailAccountRepository.from_session(session)
    account = await accounts.get_by_identity(user_id, provider, email)
    if account is None:
      account = await accounts.create(
        MailAccount(user_id=user_id, provider=provider, email=email.lower(), username=username, encrypted_credentials=encrypt(secret)), flush=True
      )
    else:
      account.username, account.encrypted_credentials = username, encrypt(secret)
      account.needs_reconnect, account.sync_error = False, None
      await session.flush()
    enqueue_job(SYNC_MAIL_ACTOR, str(account.id))
    return account

  async def disconnect(self, session: AsyncSession, account: MailAccount) -> None:
    """Forgets the mailbox and everything copied from it. Nothing changes at the provider."""
    if account.provider == MailProvider.google:
      calendar = await CalendarAccountRepository.from_session(session).get_by_identity(account.user_id, CalendarProvider.google, account.email)
      # Google withdraws everything the account gave Bessel at once, so not while its calendar is still connected.
      if calendar is None:
        try:
          async with provider_http.client() as http:
            await GoogleCalendarClient(http).revoke(decrypt(account.encrypted_credentials))
        except (httpx.HTTPError, InvalidToken):
          log.warning("mail_token_revoke_failed", account_id=str(account.id))
    await MailAccountRepository.from_session(session).delete(account, flush=True)

  async def schemas(self, session: AsyncSession, accounts: Sequence[MailAccount]) -> list[MailAccountSchema]:
    ids = [a.id for a in accounts]
    folders = await MailFolderRepository.from_session(session).list_for_accounts(ids)
    unread = await MailFolderRepository.from_session(session).unread_threads(ids)
    messages = MailMessageRepository.from_session(session)
    now = utc_now()
    return [
      MailAccountSchema(
        id=a.id,
        provider=a.provider,
        email=a.email,
        folders=[MailFolderSchema(id=f.id, name=f.name, role=f.role, unread=unread.get(f.id, 0)) for f in folders if f.account_id == a.id],
        message_count=await messages.count(a.id),
        fetching=a.backfilled_at is None and not a.needs_reconnect,
        last_synced_at=a.last_synced_at,
        changed_at=a.changed_at,
        error=a.sync_error if a.needs_reconnect or a.last_synced_at is None or now - a.last_synced_at > SILENT_BEFORE_SHOWN else None,
        needs_reconnect=a.needs_reconnect,
      )
      for a in accounts
    ]


mail_account_service = MailAccountService()
