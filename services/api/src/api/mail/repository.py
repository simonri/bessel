from collections.abc import Iterable, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import LargeBinary, and_, case, column, delete, func, literal, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import JSONB, insert
from sqlalchemy.orm import defer, undefer

from api.common.repository.base import RepositoryBase, RepositoryIDMixin
from api.common.utils import utc_now
from api.exceptions import ResourceNotFound
from api.mail.provider import RemoteFolder
from api.models.mail import FolderRole, MailAccount, MailBody, MailFile, MailFolder, MailMessage, MailOutgoing, MailPlacement, MailProvider, OutgoingStatus

BATCH = 5000


@dataclass(frozen=True)
class ThreadRow:
  thread_id: UUID
  account_id: UUID
  last_at: datetime


class MailAccountRepository(RepositoryBase[MailAccount], RepositoryIDMixin[MailAccount, UUID]):
  model = MailAccount

  async def list_for_user(self, user_id: UUID) -> Sequence[MailAccount]:
    return await self.get_all(self.get_base_statement().where(MailAccount.user_id == user_id).order_by(MailAccount.created_at))

  async def get_owned(self, account_id: UUID, user_id: UUID) -> MailAccount:
    account = await self.get_one_or_none(self.get_base_statement().where(MailAccount.id == account_id, MailAccount.user_id == user_id))
    if account is None:
      raise ResourceNotFound("Mail account not found")
    return account

  async def get_by_identity(self, user_id: UUID, provider: MailProvider, email: str) -> MailAccount | None:
    return await self.get_one_or_none(
      self.get_base_statement().where(MailAccount.user_id == user_id, MailAccount.provider == provider, func.lower(MailAccount.email) == email.lower())
    )

  async def lock(self, account_id: UUID) -> MailAccount | None:
    """The account, held until the transaction ends, so that two writers of its mail take turns."""
    return await self.get_one_or_none(self.get_base_statement().where(MailAccount.id == account_id).with_for_update().execution_options(populate_existing=True))

  async def list_due(self, checked_before: dict[MailProvider, datetime]) -> list[UUID]:
    due = [
      and_(MailAccount.provider == provider, or_(MailAccount.last_synced_at.is_(None), MailAccount.last_synced_at <= at))
      for provider, at in checked_before.items()
    ]
    return list((await self.session.execute(select(MailAccount.id).where(MailAccount.needs_reconnect.is_(False), or_(*due)))).scalars())

  async def list_silent_since(self, at: datetime) -> Sequence[MailAccount]:
    """Accounts that should be following their mailbox but haven't got through since then, and the user hasn't been told."""
    last = func.coalesce(MailAccount.last_synced_at, MailAccount.created_at)
    return await self.get_all(self.get_base_statement().where(MailAccount.needs_reconnect.is_(False), MailAccount.stale_notified_at.is_(None), last < at))


class MailFolderRepository(RepositoryBase[MailFolder], RepositoryIDMixin[MailFolder, UUID]):
  model = MailFolder

  async def list_for_account(self, account_id: UUID) -> Sequence[MailFolder]:
    return await self.get_all(self.get_base_statement().where(MailFolder.account_id == account_id).order_by(func.lower(MailFolder.name)))

  async def list_for_accounts(self, account_ids: Sequence[UUID]) -> Sequence[MailFolder]:
    return await self.get_all(self.get_base_statement().where(MailFolder.account_id.in_(account_ids)).order_by(func.lower(MailFolder.name), MailFolder.id))

  async def uids(self, account_id: UUID) -> dict[UUID, set[int]]:
    statement = select(MailPlacement.folder_id, MailPlacement.uid).join(MailFolder, MailFolder.id == MailPlacement.folder_id)
    found: dict[UUID, set[int]] = {}
    for folder_id, uid in await self.session.execute(statement.where(MailFolder.account_id == account_id, MailPlacement.uid.is_not(None))):
      found.setdefault(folder_id, set()).add(uid)
    return found

  async def replace(self, account_id: UUID, folders: Sequence[RemoteFolder]) -> tuple[dict[str, MailFolder], bool]:
    """Makes the folders the ones given; returns them by the provider's id, and whether any were added, renamed or gone."""
    known = {f.external_id: f for f in await self.list_for_account(account_id)}
    changed = False
    for remote in folders:
      folder = known.get(remote.external_id)
      if folder is None:
        folder = MailFolder(account_id=account_id, external_id=remote.external_id, name=remote.name[:500], role=remote.role)
        self.session.add(folder)
        known[remote.external_id] = folder
        changed = True
      elif (folder.name, folder.role) != (remote.name[:500], remote.role):
        folder.name, folder.role = remote.name[:500], remote.role
        changed = True
    await self.session.flush()
    return known, changed

  async def unread_threads(self, account_ids: Sequence[UUID]) -> dict[UUID, int]:
    statement = (
      select(MailPlacement.folder_id, func.count(func.distinct(MailMessage.thread_id)))
      .join(MailMessage, MailMessage.id == MailPlacement.message_id)
      .where(MailMessage.account_id.in_(account_ids), MailMessage.unread)
      .group_by(MailPlacement.folder_id)
    )
    return dict((await self.session.execute(statement)).tuples().all())


class MailMessageRepository(RepositoryBase[MailMessage], RepositoryIDMixin[MailMessage, UUID]):
  model = MailMessage

  async def known_external_ids(self, account_id: UUID, external_ids: Iterable[str]) -> set[str]:
    statement = select(MailMessage.external_id).where(MailMessage.account_id == account_id, MailMessage.external_id.in_(list(external_ids)))
    return {i for i in (await self.session.execute(statement)).scalars() if i is not None}

  async def by_external_id(self, account_id: UUID, external_ids: Iterable[str]) -> dict[str, MailMessage]:
    statement = self.get_base_statement().where(MailMessage.account_id == account_id, MailMessage.external_id.in_(list(external_ids)))
    return {m.external_id: m for m in await self.get_all(statement) if m.external_id is not None}

  async def by_uid(self, folder_id: UUID, uids: Iterable[int]) -> dict[int, MailMessage]:
    statement = (
      select(MailPlacement.uid, MailMessage)
      .join(MailMessage, MailMessage.id == MailPlacement.message_id)
      .where(MailPlacement.folder_id == folder_id, MailPlacement.uid.in_(list(uids)))
    )
    return {uid: message for uid, message in (await self.session.execute(statement)).tuples() if uid is not None}

  async def all_external_ids_since(self, account_id: UUID, since: datetime) -> set[str]:
    statement = select(MailMessage.external_id).where(MailMessage.account_id == account_id, MailMessage.received_at >= since)
    return {i for i in (await self.session.execute(statement)).scalars() if i is not None}

  async def count(self, account_id: UUID) -> int:
    return (await self.session.execute(select(func.count()).select_from(MailMessage).where(MailMessage.account_id == account_id))).scalar_one()

  async def delete_ids(self, message_ids: Sequence[UUID]) -> None:
    for start in range(0, len(message_ids), BATCH):
      await self.session.execute(delete(MailMessage).where(MailMessage.id.in_(message_ids[start : start + BATCH])))

  async def delete_external(self, account_id: UUID, external_ids: Iterable[str]) -> int:
    return await self.execute_for_rowcount(delete(MailMessage).where(MailMessage.account_id == account_id, MailMessage.external_id.in_(list(external_ids))))

  async def place(self, message_id: UUID, folder_ids: AbstractSet[UUID], uid: int | None = None) -> None:
    await self.session.execute(delete(MailPlacement).where(MailPlacement.message_id == message_id, MailPlacement.folder_id.not_in(folder_ids)))
    if folder_ids:
      statement = insert(MailPlacement).values([{"message_id": message_id, "folder_id": f, "uid": uid} for f in folder_ids])
      await self.session.execute(statement.on_conflict_do_update(index_elements=["message_id", "folder_id"], set_={"uid": statement.excluded.uid}))

  async def clear_uids(self, folder_id: UUID) -> None:
    await self.session.execute(update(MailPlacement).where(MailPlacement.folder_id == folder_id).values(uid=None))

  async def threads_of(self, account_id: UUID, message_ids: Iterable[str]) -> dict[str, UUID]:
    statement = select(MailMessage.message_id, MailMessage.thread_id).where(MailMessage.account_id == account_id, MailMessage.message_id.in_(list(message_ids)))
    return {i: thread for i, thread in (await self.session.execute(statement)).tuples() if i is not None}

  async def move_threads(self, account_id: UUID, moves: dict[UUID, UUID]) -> None:
    for old, new in moves.items():
      await self.session.execute(
        update(MailMessage).where(MailMessage.account_id == account_id, MailMessage.thread_id == old).values(thread_id=new, modified_at=utc_now())
      )

  async def existing_threads(self, account_id: UUID, thread_ids: Iterable[UUID]) -> set[UUID]:
    statement = select(MailMessage.thread_id).where(MailMessage.account_id == account_id, MailMessage.thread_id.in_(list(thread_ids))).distinct()
    return set((await self.session.execute(statement)).scalars())

  async def set_body(self, message_id: UUID, encrypted: bytes | None) -> None:
    if encrypted is None:
      await self.session.execute(delete(MailBody).where(MailBody.message_id == message_id))
      return
    # Only for a mail that is still here: a sync may have removed it while its text was read.
    row = select(MailMessage.id, literal(encrypted, LargeBinary)).where(MailMessage.id == message_id)
    statement = insert(MailBody).from_select(["message_id", "encrypted"], row)
    await self.session.execute(statement.on_conflict_do_update(index_elements=["message_id"], set_={"encrypted": statement.excluded.encrypted}))

  async def bodies(self, message_ids: Sequence[UUID]) -> dict[UUID, bytes]:
    statement = select(MailBody.message_id, MailBody.encrypted).where(MailBody.message_id.in_(message_ids))
    return dict((await self.session.execute(statement)).tuples().all())

  async def without_text(self, account_id: UUID, since: datetime, limit: int) -> list[str]:
    """The provider's ids of mail whose text should be here but isn't yet, newest first."""
    thrown_away = (
      select(MailPlacement.message_id)
      .join(MailFolder, MailFolder.id == MailPlacement.folder_id)
      .where(MailPlacement.message_id == MailMessage.id, MailFolder.role.in_([FolderRole.junk, FolderRole.trash]))
    )
    statement = (
      select(MailMessage.external_id)
      .where(
        MailMessage.account_id == account_id,
        MailMessage.received_at >= since,
        MailMessage.external_id.is_not(None),
        ~select(MailBody.message_id).where(MailBody.message_id == MailMessage.id).exists(),
        ~thrown_away.exists(),
      )
      .order_by(MailMessage.received_at.desc())
      .limit(limit)
    )
    return [i for i in (await self.session.execute(statement)).scalars() if i is not None]

  async def forget_bodies_before(self, day: datetime) -> int:
    old = select(MailMessage.id).where(MailMessage.received_at < day)
    return await self.execute_for_rowcount(delete(MailBody).where(MailBody.message_id.in_(old)))

  async def list_threads(
    self,
    user_id: UUID,
    *,
    role: FolderRole | None = None,
    folder_id: UUID | None = None,
    account_id: UUID | None = None,
    search: str | None = None,
    unread: bool = False,
    people: bool = False,
    message_ids: Sequence[UUID] | None = None,
    after: tuple[datetime, UUID] | None = None,
    limit: int,
  ) -> list[ThreadRow]:
    """Conversations with a message in the folder, by when its latest there came, newest first."""
    last_at = func.max(MailMessage.received_at)
    statement = (
      select(MailMessage.thread_id, MailMessage.account_id, last_at)
      .join(MailAccount, MailAccount.id == MailMessage.account_id)
      .join(MailPlacement, MailPlacement.message_id == MailMessage.id)
      .join(MailFolder, MailFolder.id == MailPlacement.folder_id)
      .where(MailAccount.user_id == user_id)
      .group_by(MailMessage.thread_id, MailMessage.account_id)
      .order_by(last_at.desc(), MailMessage.thread_id.desc())
      .limit(limit)
    )
    if folder_id is not None:
      statement = statement.where(MailFolder.id == folder_id)
    elif role is not None:
      statement = statement.where(MailFolder.role == role)
    if account_id is not None:
      statement = statement.where(MailMessage.account_id == account_id)
    if search:
      # Each word somewhere in the subject or the sender: "anna faktura" is a mail about an invoice from Anna.
      for word in search.split():
        statement = statement.where(
          or_(*(column.icontains(word, autoescape=True) for column in (MailMessage.subject, MailMessage.sender_name, MailMessage.sender_address)))
        )
    if message_ids is not None:
      statement = statement.where(MailMessage.id.in_(message_ids))
    if search or message_ids is not None:
      statement = statement.where(or_(MailFolder.role.is_(None), MailFolder.role.not_in([FolderRole.junk, FolderRole.trash])))
    if unread:
      statement = statement.having(func.bool_or(MailMessage.unread))
    if people:
      statement = statement.having(func.bool_or(~MailMessage.automated))
    if after is not None:
      statement = statement.having(tuple_(last_at, MailMessage.thread_id) < after)
    return [ThreadRow(*row) for row in (await self.session.execute(statement)).tuples()]

  async def in_threads(self, user_id: UUID, thread_ids: Sequence[UUID]) -> Sequence[MailMessage]:
    statement = (
      self.get_base_statement()
      .join(MailAccount, MailAccount.id == MailMessage.account_id)
      .where(MailAccount.user_id == user_id, MailMessage.thread_id.in_(thread_ids))
      .order_by(MailMessage.received_at, MailMessage.id)
    )
    return await self.get_all(statement)

  async def get_owned(self, message_id: UUID, user_id: UUID) -> MailMessage:
    message = await self.get_one_or_none(
      self.get_base_statement().join(MailAccount, MailAccount.id == MailMessage.account_id).where(MailMessage.id == message_id, MailAccount.user_id == user_id)
    )
    if message is None:
      raise ResourceNotFound("That mail is no longer here")
    return message

  async def list_owned(self, message_ids: Sequence[UUID], user_id: UUID) -> Sequence[MailMessage]:
    return await self.get_all(
      self.get_base_statement()
      .join(MailAccount, MailAccount.id == MailMessage.account_id)
      .where(MailMessage.id.in_(message_ids), MailAccount.user_id == user_id)
    )

  async def reread(self, message_id: UUID) -> MailMessage | None:
    return await self.get_one_or_none(self.get_base_statement().where(MailMessage.id == message_id).execution_options(populate_existing=True))

  async def own_name(self, account: MailAccount) -> str | None:
    """What the user calls themselves in the mail they have sent from this address."""
    statement = (
      select(MailMessage.sender_name)
      .join(MailPlacement, MailPlacement.message_id == MailMessage.id)
      .join(MailFolder, MailFolder.id == MailPlacement.folder_id)
      .where(
        MailMessage.account_id == account.id,
        MailFolder.role == FolderRole.sent,
        func.lower(MailMessage.sender_address) == account.email.lower(),
        MailMessage.sender_name.is_not(None),
      )
      .order_by(MailMessage.received_at.desc())
      .limit(1)
    )
    return (await self.session.execute(statement)).scalar_one_or_none()

  async def people(self, user_id: UUID, words: str, limit: int) -> list[tuple[str | None, str]]:
    """Those the user has written to or heard from whose name or address holds the words: first the ones written to most.
    Newsletters and the like don't count."""
    to = func.jsonb_array_elements(MailMessage.recipients["to"]).table_valued(column("value", JSONB)).render_derived(name="recipient")
    own = select(MailAccount.id).where(MailAccount.user_id == user_id)
    written = (
      select(to.c.value["name"].astext.label("name"), func.lower(to.c.value["address"].astext).label("address"), literal(10).label("weight"))
      .select_from(MailMessage)
      .join(MailPlacement, MailPlacement.message_id == MailMessage.id)
      .join(MailFolder, and_(MailFolder.id == MailPlacement.folder_id, MailFolder.role == FolderRole.sent))
      .join(to, literal(True))
      .where(MailMessage.account_id.in_(own))
    )
    heard = select(MailMessage.sender_name, func.lower(MailMessage.sender_address), literal(1)).where(
      MailMessage.account_id.in_(own), MailMessage.automated.is_(False), MailMessage.sender_address.is_not(None)
    )
    everyone = written.union_all(heard).subquery()
    statement = (
      select(func.max(everyone.c.name), everyone.c.address)
      .where(everyone.c.address.not_in(select(func.lower(MailAccount.email)).where(MailAccount.user_id == user_id)))
      .group_by(everyone.c.address)
      .order_by(func.sum(everyone.c.weight).desc(), everyone.c.address)
      .limit(limit)
    )
    for word in words.split():
      statement = statement.where(or_(everyone.c.name.icontains(word, autoescape=True), everyone.c.address.icontains(word, autoescape=True)))
    return [(name, address) for name, address in (await self.session.execute(statement)).tuples()]

  async def forget_thrown_away(self) -> int:
    """Mail deleted from Bessel keeps its text for the rest of the day, so that taking it back brings all of it back."""
    thrown_away = (
      select(MailPlacement.message_id)
      .join(MailFolder, MailFolder.id == MailPlacement.folder_id)
      .where(MailFolder.role.in_([FolderRole.junk, FolderRole.trash]))
    )
    await self.session.execute(
      update(MailMessage).where(MailMessage.id.in_(thrown_away), MailMessage.encrypted_snippet.is_not(None)).values(encrypted_snippet=None)
    )
    return await self.execute_for_rowcount(delete(MailBody).where(MailBody.message_id.in_(thrown_away)))

  async def folders_of(self, message_ids: Sequence[UUID]) -> dict[UUID, list[tuple[MailFolder, int | None]]]:
    order = case((MailFolder.role.is_(None), 1), else_=0)
    statement = (
      select(MailPlacement.message_id, MailFolder, MailPlacement.uid)
      .join(MailFolder, MailFolder.id == MailPlacement.folder_id)
      .where(MailPlacement.message_id.in_(message_ids))
      .order_by(order, MailFolder.name)
    )
    found: dict[UUID, list[tuple[MailFolder, int | None]]] = {}
    for message_id, folder, uid in (await self.session.execute(statement)).tuples():
      found.setdefault(message_id, []).append((folder, uid))
    return found


class MailOutgoingRepository(RepositoryBase[MailOutgoing], RepositoryIDMixin[MailOutgoing, UUID]):
  model = MailOutgoing

  async def list_shown(self, user_id: UUID, sent_since: datetime) -> Sequence[MailOutgoing]:
    """What isn't settled, and what was just sent until it turns up in the copy of Sent."""
    copied = select(MailMessage.id).where(MailMessage.account_id == MailOutgoing.account_id, MailMessage.message_id == MailOutgoing.message_id)
    return await self.get_all(
      self.get_base_statement()
      .join(MailAccount, MailAccount.id == MailOutgoing.account_id)
      .where(
        MailAccount.user_id == user_id,
        or_(MailOutgoing.status != OutgoingStatus.sent, and_(MailOutgoing.sent_at > sent_since, ~copied.exists())),
      )
      .order_by(MailOutgoing.created_at)
      # Asked for every second while something is on its way, and the message may be 25 MB.
      .options(defer(MailOutgoing.encrypted_raw))
    )

  async def lock(self, outgoing_id: UUID) -> MailOutgoing | None:
    """Held until the transaction ends: a mail is either called back or sent, never both."""
    return await self.get_one_or_none(
      self.get_base_statement().where(MailOutgoing.id == outgoing_id).with_for_update().execution_options(populate_existing=True)
    )

  async def lock_owned(self, outgoing_id: UUID, user_id: UUID) -> MailOutgoing:
    statement = (
      self.get_base_statement()
      .join(MailAccount, MailAccount.id == MailOutgoing.account_id)
      .where(MailOutgoing.id == outgoing_id, MailAccount.user_id == user_id)
      .with_for_update(of=MailOutgoing)
      .execution_options(populate_existing=True)
    )
    outgoing = await self.get_one_or_none(statement)
    if outgoing is None:
      raise ResourceNotFound("That mail is no longer waiting to be sent")
    return outgoing

  async def list_overdue(self, now: datetime) -> list[UUID]:
    """Waiting past their time: the job that should have sent them was lost."""
    late = now - timedelta(seconds=15)
    return list(
      (await self.session.execute(select(MailOutgoing.id).where(MailOutgoing.status == OutgoingStatus.waiting, MailOutgoing.send_at < late))).scalars()
    )

  async def list_interrupted(self, started_before: datetime) -> list[UUID]:
    statement = select(MailOutgoing.id).where(MailOutgoing.status == OutgoingStatus.sending, MailOutgoing.started_at < started_before)
    return list((await self.session.execute(statement)).scalars())

  async def list_unfiled(self, sent_since: datetime) -> list[UUID]:
    statement = select(MailOutgoing.id).where(MailOutgoing.status == OutgoingStatus.sent, MailOutgoing.filed.is_(False), MailOutgoing.sent_at > sent_since)
    return list((await self.session.execute(statement)).scalars())

  async def forget_sent(self, before: datetime) -> None:
    await self.session.execute(delete(MailOutgoing).where(MailOutgoing.status == OutgoingStatus.sent, MailOutgoing.sent_at < before))


class MailFileRepository(RepositoryBase[MailFile], RepositoryIDMixin[MailFile, UUID]):
  model = MailFile

  async def list_owned(self, file_ids: Sequence[UUID], user_id: UUID) -> Sequence[MailFile]:
    """With their contents."""
    return await self.get_all(self.get_base_statement().where(MailFile.id.in_(file_ids), MailFile.user_id == user_id).options(undefer(MailFile.encrypted)))

  async def total_size(self, user_id: UUID) -> int:
    return (await self.session.execute(select(func.coalesce(func.sum(MailFile.size), 0)).where(MailFile.user_id == user_id))).scalar_one()

  async def put_in(self, file_ids: Sequence[UUID], outgoing: MailOutgoing) -> None:
    await self.session.execute(update(MailFile).where(MailFile.id.in_(file_ids)).values(outgoing_id=outgoing.id))

  async def delete_owned(self, file_id: UUID, user_id: UUID) -> None:
    await self.session.execute(delete(MailFile).where(MailFile.id == file_id, MailFile.user_id == user_id))

  async def forget(self, unused_since: datetime) -> None:
    """Those of mail that has been sent, and those nobody sent."""
    sent = select(MailOutgoing.id).where(MailOutgoing.status == OutgoingStatus.sent)
    await self.session.execute(
      delete(MailFile).where(or_(MailFile.outgoing_id.in_(sent), and_(MailFile.outgoing_id.is_(None), MailFile.created_at < unused_since)))
    )
