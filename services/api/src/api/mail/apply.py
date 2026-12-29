"""Writes what a sync read into the copy. Everything here happens in one transaction, with the account held."""

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID, uuid4, uuid5

from api.common.encryption import encrypt
from api.mail.content import snippet
from api.mail.gmail import STARRED, UNREAD, Change, folders_from
from api.mail.imap import WITHOUT_TEXT, MailboxChanges
from api.mail.messages import Address
from api.mail.provider import RemoteMessage
from api.mail.repository import MailFolderRepository, MailMessageRepository
from api.mail.store import keep_since, pack
from api.models.mail import MailAccount, MailFolder, MailMessage
from api.postgres import AsyncSession


def _people(addresses: Sequence[Address]) -> list[dict[str, str | None]]:
  return [{"name": a.name, "address": a.address} for a in addresses]


def _files(remote: RemoteMessage) -> list[dict[str, str | int | None]]:
  return [
    {"section": a.section, "name": a.name, "content_type": a.content_type, "size": a.size, "content_id": a.content_id, "encoding": a.encoding}
    for a in remote.attachments
  ]


def _own_thread(account: MailAccount, message_id: str) -> UUID:
  return uuid5(account.id, message_id)


class MailWriter:
  def __init__(self, session: AsyncSession, account: MailAccount, *, read_at: datetime) -> None:
    self.session = session
    self.account = account
    # When the provider was asked: what the user has marked since then is newer than its answer.
    self.read_at = read_at
    self.folders = MailFolderRepository.from_session(session)
    self.messages = MailMessageRepository.from_session(session)

  def _mark(self, row: MailMessage, *, unread: bool, flagged: bool) -> bool:
    if row.marked_at is not None and row.marked_at >= self.read_at:
      unread = row.unread
    changed = (row.unread, row.flagged) != (unread, flagged)
    row.unread, row.flagged = unread, flagged
    return changed

  async def _threads(self, messages: Sequence[RemoteMessage]) -> list[UUID]:
    """The conversation each belongs to. With IMAP the first message a mail refers to names it, whatever order they are
    read in; when a mail turns out to join two that were apart, they become one."""
    if all(m.thread_ref for m in messages):
      return [uuid5(self.account.id, f"gmail:{m.thread_ref}") for m in messages]
    known = await self.messages.threads_of(self.account.id, {i for m in messages for i in m.references})
    threads: dict[int, UUID] = {}
    joined: dict[UUID, UUID] = {}
    for index, m in sorted(enumerate(messages), key=lambda pair: pair[1].received_at):
      roots = [_own_thread(self.account, i) for i in (*m.references[:1], *([m.message_id] if m.message_id else []))]
      thread = next((known[i] for i in m.references if i in known), None) or (roots[0] if roots else uuid4())
      for root in roots:
        if root != thread:
          joined[root] = thread
      if m.message_id:
        known[m.message_id] = thread
      threads[index] = thread

    def settled(thread: UUID) -> UUID:
      seen: set[UUID] = set()
      while thread in joined and thread not in seen:
        seen.add(thread)
        thread = joined[thread]
      return thread

    apart = await self.messages.existing_threads(self.account.id, joined)
    await self.messages.move_threads(self.account.id, {old: settled(old) for old in apart if settled(old) != old})
    return [settled(threads[i]) for i in range(len(messages))]

  async def _add(self, messages: Sequence[RemoteMessage], folders: dict[str, MailFolder]) -> None:
    since = keep_since()
    for remote, thread_id in zip(messages, await self._threads(messages), strict=True):
      row = MailMessage(
        account_id=self.account.id,
        external_id=remote.external_id,
        thread_id=thread_id,
        message_id=remote.message_id[:500] if remote.message_id else None,
        references=[i[:500] for i in remote.references[-50:]],
        labels=sorted(remote.labels),
        subject=remote.subject[:1000],
        sender_name=remote.sender.name[:500] if remote.sender and remote.sender.name else None,
        sender_address=remote.sender.address[:500] if remote.sender else None,
        recipients={"to": _people(remote.to), "cc": _people(remote.cc), "reply_to": _people(remote.reply_to)},
        received_at=remote.received_at,
        size=remote.size,
        unread=remote.unread,
        flagged=remote.flagged,
        automated=remote.automated,
        attachments=_files(remote),
      )
      await self.messages.create(row, flush=True)
      placed = [folders[f] for f in remote.folders if f in folders]
      await self.messages.place(row.id, {f.id for f in placed}, remote.uid)
      await self.keep_text(row, remote, placed, since)

  async def keep_text(self, row: MailMessage, remote: RemoteMessage, placed: Sequence[MailFolder], since: datetime) -> None:
    if remote.content is not None:
      row.attachments = _files(remote)
    if any(f.role in WITHOUT_TEXT for f in placed):
      return
    if remote.content is None:
      row.encrypted_snippet = encrypt(remote.preview) if remote.preview else row.encrypted_snippet
      return
    row.encrypted_snippet = encrypt(snippet(remote.content))
    if row.received_at >= since:
      await self.messages.set_body(row.id, pack(remote.content))

  async def add_new(self, messages: Sequence[RemoteMessage]) -> None:
    """Mail found by a search or by going further back: only what isn't here already."""
    folders = {f.external_id: f for f in await self.folders.list_for_account(self.account.id)}
    known_ids = await self.messages.known_external_ids(self.account.id, [m.external_id for m in messages if m.external_id])
    fresh = []
    for m in messages:
      if m.external_id is not None:
        if m.external_id not in known_ids:
          fresh.append(m)
      elif m.uid is not None:
        folder = folders.get(next(iter(m.folders)))
        if folder is not None and not await self.messages.by_uid(folder.id, [m.uid]):
          fresh.append(m)
    await self._add(fresh, folders)

  async def add_texts(self, messages: Sequence[RemoteMessage]) -> None:
    """The texts of mail whose headers are here."""
    rows = await self.messages.by_external_id(self.account.id, [m.external_id for m in messages if m.external_id])
    placed = await self.messages.folders_of([row.id for row in rows.values()])
    for remote in messages:
      if (row := rows.get(remote.external_id or "")) is not None:
        await self.keep_text(row, remote, [folder for folder, _ in placed.get(row.id, [])], keep_since())

  async def _forget_text(self, row: MailMessage) -> None:
    row.encrypted_snippet = None
    await self.messages.set_body(row.id, None)

  # iCloud

  async def imap_changes(self, changes: MailboxChanges) -> bool:
    """Whether anything differs from before."""
    folders, changed = await self.folders.replace(self.account.id, changes.folders)
    gone: list[MailMessage] = []
    arrived: list[RemoteMessage] = []
    for found in changes.changed:
      folder = folders[found.folder.external_id]
      if found.renumbered:
        known = (await self.folders.uids(self.account.id)).get(folder.id, set())
        gone += (await self.messages.by_uid(folder.id, known)).values()
        await self.messages.clear_uids(folder.id)
        have: dict[int, MailMessage] = {}
      else:
        have = await self.messages.by_uid(folder.id, {*found.flags, *found.vanished, *(m.uid for m in found.messages if m.uid is not None)})
        gone += [have[uid] for uid in found.vanished if uid in have]
        for uid, (unread, flagged) in found.flags.items():
          if uid in have:
            changed |= self._mark(have[uid], unread=unread, flagged=flagged)
      arrived += [m for m in found.messages if m.uid not in have]
      mark = found.mark if found.complete else found.mark.unfinished()
      folder.uid_validity, folder.uid_next, folder.remote_count, folder.mod_seq = mark.uid_validity, mark.uid_next, mark.count, mark.mod_seq

    # A moved mail disappears from one folder and turns up in another, with the same id and size: it stays the same mail
    # here, so a task or a link that points to it still finds it.
    moved: dict[tuple[str, int], list[MailMessage]] = {}
    for row in gone:
      if row.message_id:
        moved.setdefault((row.message_id, row.size), []).append(row)
    new: list[RemoteMessage] = []
    stayed: set[UUID] = set()
    for remote in arrived:
      match = moved.get(((remote.message_id or "")[:500], remote.size))
      if not match:
        new.append(remote)
        continue
      row = match.pop()
      stayed.add(row.id)
      folder = folders[next(iter(remote.folders))]
      await self.messages.place(row.id, {folder.id}, remote.uid)
      self._mark(row, unread=remote.unread, flagged=remote.flagged)
      if folder.role in WITHOUT_TEXT:
        await self._forget_text(row)
      elif row.encrypted_snippet is None:
        await self.keep_text(row, remote, [folder], keep_since())
    lost = [row.id for row in gone if row.id not in stayed]
    await self.messages.delete_ids(lost)
    await self._add(new, folders)
    listed = {f.external_id for f in changes.folders}
    removed = [f for external_id, f in folders.items() if external_id not in listed]
    for folder in removed:
      await self._remove_folder(folder)
    return bool(changed or gone or arrived or removed)

  async def _remove_folder(self, folder: MailFolder) -> None:
    uids = (await self.folders.uids(self.account.id)).get(folder.id, set())
    await self.messages.delete_ids([m.id for m in (await self.messages.by_uid(folder.id, uids)).values()])
    await self.folders.delete(folder, flush=True)

  # Gmail

  async def gmail_labels(self, row: MailMessage, labels: set[str], folders: dict[str, MailFolder]) -> bool:
    if set(row.labels) == labels:
      return False
    row.labels = sorted(labels)
    self._mark(row, unread=UNREAD in labels, flagged=STARRED in labels)
    placed = [folders[f] for f in folders_from(sorted(labels)) if f in folders]
    await self.messages.place(row.id, {f.id for f in placed})
    if any(f.role in WITHOUT_TEXT for f in placed):
      await self._forget_text(row)
    return True

  async def gmail_changes(self, changes: Sequence[Change], added: Sequence[RemoteMessage], folders: dict[str, MailFolder]) -> bool:
    """Gmail's own list of what happened, in order. Each step gives the same result when it is done twice."""
    deleted = {c.message_id for c in changes if c.kind == "deleted"}
    rows = await self.messages.by_external_id(self.account.id, {c.message_id for c in changes} | {m.external_id for m in added if m.external_id})
    changed = False
    for change in changes:
      row = rows.get(change.message_id)
      if row is None or change.message_id in deleted or not change.labels:
        continue
      before = set(row.labels)
      changed |= await self.gmail_labels(row, before | change.labels if change.kind == "labels_added" else before - change.labels, folders)
    if deleted:
      changed |= bool(await self.messages.delete_external(self.account.id, deleted))
    fresh = [m for m in added if m.external_id not in rows and m.external_id not in deleted]
    await self._add(fresh, folders)
    return changed or bool(fresh)
