"""Archiving, deleting and putting back. Done at the provider first, then in the copy, so what shows here is so everywhere.

Nothing is ever deleted for good: that is up to the provider, which empties its trash after 30 days.
"""

from collections.abc import Sequence
from uuid import UUID

from api.calendars import http as provider_http
from api.common.encryption import decrypt
from api.common.utils import utc_now
from api.exceptions import ResourceNotFound, ServiceUnavailableError
from api.mail import imap
from api.mail.gmail import GmailClient, folders_from
from api.mail.provider import MailProviderError
from api.mail.repository import MailAccountRepository, MailFolderRepository, MailMessageRepository
from api.mail.schemas import MailMovedMessage, MoveTarget
from api.mail.sync import in_mailbox
from api.models.mail import FolderRole, MailAccount, MailFolder, MailMessage, MailProvider
from api.postgres import AsyncSession

ARCHIVE_NAME = "Archive"
# The labels that say where a mail lies; the user's own say what it is about, and stay.
PLACES = {"INBOX": FolderRole.inbox, "SPAM": FolderRole.junk, "TRASH": FolderRole.trash}
_OUT_OF_THE_WAY = {FolderRole.junk, FolderRole.trash}
_OWN = {FolderRole.sent, FolderRole.drafts}
_OWN_LABELS = {"SENT", "DRAFT"}

type Move = tuple[MailMessage, MailFolder]


def _leaves(roles: set[FolderRole | None], to: MoveTarget, *, thrown_away: bool) -> bool:
  """Whether a mail in these folders is one of those the user means. `thrown_away`: some of the conversation is in the
  trash or in junk, so taking it back is about that."""
  match to:
    case FolderRole.archive:
      return FolderRole.inbox in roles
    case FolderRole.junk:
      return not roles & {*_OUT_OF_THE_WAY, *_OWN}
    case FolderRole.trash:
      return FolderRole.trash not in roles
    case _:
      return bool(roles & _OUT_OF_THE_WAY) if thrown_away else not roles & {FolderRole.inbox, *_OWN}


class MailMovingService:
  async def move(self, session: AsyncSession, user_id: UUID, thread_id: UUID, to: MoveTarget) -> list[MailMovedMessage]:
    """What was moved and where it was, to put it back by."""
    messages = MailMessageRepository.from_session(session)
    everything = await messages.in_threads(user_id, [thread_id])
    if not everything:
      raise ResourceNotFound("That mail is no longer here")
    placed = await messages.folders_of([m.id for m in everything])
    roles = {m.id: {folder.role for folder, _ in placed.get(m.id, [])} for m in everything}
    thrown_away = any(r & _OUT_OF_THE_WAY for r in roles.values())
    chosen = [m for m in everything if _leaves(roles[m.id], to, thrown_away=thrown_away)]
    before = [MailMovedMessage(message_id=m.id, folder_ids=[folder.id for folder, _ in placed.get(m.id, [])]) for m in chosen]
    if not chosen:
      return []
    account = await MailAccountRepository.from_session(session).get_owned(chosen[0].account_id, user_id)
    if account.provider == MailProvider.google:
      await self._relabel(
        session,
        account,
        [(m, {label for label, role in PLACES.items() if role == to and not (to == FolderRole.inbox and _OWN_LABELS & set(m.labels))}) for m in chosen],
      )
      return before
    folders = await MailFolderRepository.from_session(session).list_for_account(account.id)
    target = next((f for f in folders if f.role == to), None)
    if target is None and to == FolderRole.archive:
      target = await self._archive(session, account)
    if target is None:
      raise ServiceUnavailableError(f"iCloud Mail has no {to} folder")
    sent = next((f for f in folders if f.role == FolderRole.sent), target)
    own = {account.email.lower(), account.username.lower()}
    moved = await self._carry(session, account, [(m, sent if to == FolderRole.inbox and (m.sender_address or "").lower() in own else target) for m in chosen])
    return [m for m in before if m.message_id in moved]

  async def put_back(self, session: AsyncSession, user_id: UUID, moved: Sequence[MailMovedMessage]) -> None:
    messages = MailMessageRepository.from_session(session)
    rows = {m.id: m for m in await messages.list_owned([m.message_id for m in moved], user_id)}
    if not rows:
      raise ResourceNotFound("That mail is no longer here")
    accounts = MailAccountRepository.from_session(session)
    for account_id in {m.account_id for m in rows.values()}:
      account = await accounts.get_owned(account_id, user_id)
      folders = {f.id: f for f in await MailFolderRepository.from_session(session).list_for_account(account_id)}
      wanted = [
        (row, [folders[i] for i in m.folder_ids if i in folders]) for m in moved if (row := rows.get(m.message_id)) is not None and row.account_id == account_id
      ]
      if account.provider == MailProvider.google:
        await self._relabel(session, account, [(row, {f.external_id for f in into} & PLACES.keys()) for row, into in wanted])
      else:
        await self._carry(session, account, [(row, into[0]) for row, into in wanted if into])

  async def _relabel(self, session: AsyncSession, account: MailAccount, wanted: Sequence[tuple[MailMessage, set[str]]]) -> None:
    alike: dict[tuple[frozenset[str], frozenset[str]], list[MailMessage]] = {}
    for message, places in wanted:
      now = set(message.labels) & PLACES.keys()
      if now != places and message.external_id:
        alike.setdefault((frozenset(places - now), frozenset(now - places)), []).append(message)
    try:
      async with provider_http.client() as http:
        gmail = GmailClient(http, decrypt(account.encrypted_credentials))
        for (add, remove), group in alike.items():
          await gmail.change_labels([m.external_id for m in group if m.external_id], add=add, remove=remove)
    except MailProviderError as error:
      raise ServiceUnavailableError(f"{error}. The mail is where it was.") from error
    if await self._hold(session, account) is None:
      return
    messages = MailMessageRepository.from_session(session)
    folders = {f.external_id: f.id for f in await MailFolderRepository.from_session(session).list_for_account(account.id)}
    for (add, remove), group in alike.items():
      for message_id in [m.id for m in group]:
        # As it is now: a sync may have changed or removed it meanwhile.
        message = await messages.reread(message_id)
        if message is None:
          continue
        message.labels = sorted((set(message.labels) | add) - remove)
        await messages.place(message.id, {folders[f] for f in folders_from(message.labels) if f in folders})
    await session.flush()

  async def _carry(self, session: AsyncSession, account: MailAccount, wanted: Sequence[Move]) -> set[UUID]:
    messages = MailMessageRepository.from_session(session)
    placed = await messages.folders_of([m.id for m, _ in wanted])
    trips: dict[tuple[UUID, UUID], tuple[MailFolder, MailFolder, dict[int, UUID]]] = {}
    for message, target in wanted:
      for source, uid in placed.get(message.id, [])[:1]:
        if uid is not None and source.id != target.id:
          trips.setdefault((source.id, target.id), (source, target, {}))[2][uid] = message.id
    username, password = account.username, decrypt(account.encrypted_credentials)
    done: list[tuple[MailFolder, dict[UUID, int | None]]] = []

    def carry() -> None:
      with imap.signed_in(username, password) as box:
        for source, target, uids in trips.values():
          numbers = box.move(source.external_id, source.uid_validity, list(uids), target.external_id)
          done.append((target, {message_id: numbers.get(uid) for uid, message_id in uids.items()}))

    failure: MailProviderError | None = None
    try:
      await in_mailbox(carry)
    except MailProviderError as error:
      failure = error
    moved: set[UUID] = set()
    if done and await self._hold(session, account) is not None:
      for target, numbers in done:
        # A sync may have seen the copy before the original was gone, and taken it for another mail.
        seen = await messages.by_uid(target.id, [uid for uid in numbers.values() if uid is not None])
        await messages.delete_ids([row.id for uid, row in seen.items() if numbers.get(row.id) != uid])
        # Without a number it can't be followed: it leaves the copy, and the next sync finds it where it now is.
        await messages.delete_ids([i for i, uid in numbers.items() if uid is None])
        for message_id, uid in numbers.items():
          if uid is not None and await messages.get_by_id(message_id) is not None:
            await messages.place(message_id, {target.id}, uid)
            moved.add(message_id)
      await session.flush()
    if failure is not None and not done:
      raise ServiceUnavailableError(f"{failure}. The mail is where it was.") from failure
    return moved

  async def _archive(self, session: AsyncSession, account: MailAccount) -> MailFolder:
    username, password = account.username, decrypt(account.encrypted_credentials)

    def create() -> None:
      with imap.signed_in(username, password) as box:
        box.create(ARCHIVE_NAME)

    try:
      await in_mailbox(create)
    except MailProviderError as error:
      raise ServiceUnavailableError(f"{error}. The mail is where it was.") from error
    return await MailFolderRepository.from_session(session).create(
      MailFolder(account_id=account.id, external_id=ARCHIVE_NAME, name=ARCHIVE_NAME, role=FolderRole.archive), flush=True
    )

  async def _hold(self, session: AsyncSession, account: MailAccount) -> MailAccount | None:
    held = await MailAccountRepository.from_session(session).lock(account.id)
    if held is not None:
      held.changed_at = utc_now()
    return held


mail_moving_service = MailMovingService()
