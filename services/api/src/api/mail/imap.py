"""iCloud Mail for the sync: what each folder holds, what changed, and messages in parts. Blocking; run it in a thread.

Every read is BODY.PEEK in a folder opened read-only, so nothing is marked as read by syncing.
"""

import base64
import imaplib
import quopri
from collections.abc import Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from api.mail.content import MAX_PART_BYTES, Part, attachments, compose, decode, text_parts
from api.mail.imap_response import fetched, number, structure
from api.mail.mailbox import Criterion, ImapMailbox, MailboxAuthError, imap_date
from api.mail.messages import HEADER_FIELDS, envelope
from api.mail.provider import MailAuthError, MailProviderError, RemoteFolder, RemoteMessage
from api.models.mail import FolderRole

FETCH_BATCH = 50
STATUS_ITEMS = "(MESSAGES UIDNEXT UIDVALIDITY HIGHESTMODSEQ)"
_ROLE_FLAGS = {
  "\\Sent": FolderRole.sent,
  "\\Drafts": FolderRole.drafts,
  "\\Archive": FolderRole.archive,
  "\\Junk": FolderRole.junk,
  "\\Trash": FolderRole.trash,
}
# iCloud says only which folder is Sent and which is Trash; the others go by the names mail apps give them.
_ROLE_NAMES = {
  "sent messages": FolderRole.sent,
  "sent": FolderRole.sent,
  "sent items": FolderRole.sent,
  "drafts": FolderRole.drafts,
  "archive": FolderRole.archive,
  "junk": FolderRole.junk,
  "spam": FolderRole.junk,
  "deleted messages": FolderRole.trash,
  "trash": FolderRole.trash,
}
# Their text isn't kept: it is mail the user threw away or never wanted.
WITHOUT_TEXT = {FolderRole.junk, FolderRole.trash}


@dataclass(frozen=True)
class FolderMark:
  """What a folder looked like, to tell whether anything in it has changed."""

  uid_validity: int
  uid_next: int
  count: int
  mod_seq: int | None

  @property
  def complete(self) -> bool:
    return self.count >= 0

  def unfinished(self) -> "FolderMark":
    """Never the same as a folder's own mark, so it is gone through again; what has changed since is still known."""
    return FolderMark(self.uid_validity, 0, -1, self.mod_seq)


@dataclass(frozen=True)
class KnownFolder:
  mark: FolderMark | None
  uids: frozenset[int]


@dataclass
class FolderChanges:
  folder: RemoteFolder
  mark: FolderMark
  # Nothing left to read, so `mark` can be trusted next time.
  complete: bool = True
  # The server numbered the folder anew: the uids known so far mean nothing any more.
  renumbered: bool = False
  vanished: frozenset[int] = frozenset()
  # uid -> (unread, flagged)
  flags: dict[int, tuple[bool, bool]] = field(default_factory=dict)
  messages: list[RemoteMessage] = field(default_factory=list)


@dataclass
class MailboxChanges:
  folders: list[RemoteFolder]
  changed: list[FolderChanges]
  # All of the last year's mail is here.
  complete: bool


FILING_TIMEOUT_SECONDS = 300


class SyncMailbox(ImapMailbox):
  def roles(self) -> list[RemoteFolder]:
    listed = [f for f in self.folders() if not f.flags & {"\\Noselect", "\\NonExistent"}]
    taken: set[FolderRole] = set()
    found: dict[str, FolderRole | None] = {}
    for folder in listed:
      role = FolderRole.inbox if folder.name.upper() == "INBOX" else next((r for flag, r in _ROLE_FLAGS.items() if flag in folder.flags), None)
      if role is not None and role not in taken:
        found[folder.name] = role
        taken.add(role)
    for folder in listed:
      role = _ROLE_NAMES.get(folder.name.lower())
      if folder.name not in found and role is not None and role not in taken:
        found[folder.name] = role
        taken.add(role)
    if FolderRole.inbox not in taken:
      raise MailProviderError("iCloud Mail didn't list the inbox")
    order = [FolderRole.inbox, FolderRole.sent, FolderRole.drafts, FolderRole.archive, None, FolderRole.junk, FolderRole.trash]
    folders = [RemoteFolder(f.name, "Inbox" if found.get(f.name) == FolderRole.inbox else f.name, found.get(f.name)) for f in listed]
    return sorted(folders, key=lambda f: order.index(f.role))

  def mark(self, folder: str) -> FolderMark:
    items = STATUS_ITEMS if "CONDSTORE" in self.capabilities else "(MESSAGES UIDNEXT UIDVALIDITY)"
    found = _statuses(self._check(self.conn.status(self._quoted(folder), items), f"look at {folder}"))
    if not found:
      raise MailProviderError(f"iCloud Mail didn't say what is in {folder}")
    return found[0][1]

  def marks(self, folders: Sequence[RemoteFolder]) -> dict[str, FolderMark]:
    """Every folder's mark: in one question where the server can (LIST-STATUS), since each takes a trip to Apple."""
    if not {"LIST-STATUS", "CONDSTORE"} <= set(self.capabilities):
      return {f.external_id: self.mark(f.external_id) for f in folders}
    self.conn.untagged_responses.pop("STATUS", None)
    self._check(self.conn._simple_command("LIST", '""', '"*"', f"RETURN (STATUS {STATUS_ITEMS})"), "look at the folders")  # type: ignore[attr-defined]
    self.conn.untagged_responses.pop("LIST", None)
    by_name: dict[str, FolderMark] = {}
    for name, mark in _statuses(self.conn.untagged_responses.pop("STATUS", None) or []):
      by_name[name] = mark
    return {f.external_id: by_name.get(self._server_name(f.external_id)) or self.mark(f.external_id) for f in folders}

  def _find(self, *keys: str) -> list[int]:
    """Uids in the open folder matching all of the keys, newest first."""
    data = self._check(self.conn.uid("SEARCH", *keys), "search")
    return sorted((int(uid) for uid in (data[0] or b"").split()), reverse=True) if data and isinstance(data[0], bytes) else []

  def changes(self, known: dict[str, KnownFolder], since: date, limit: int) -> MailboxChanges:
    """What differs from `known`, with at most `limit` new messages, the newest of the most important folder first."""
    folders = self.roles()
    marks = self.marks(folders)
    changed: list[FolderChanges] = []
    left, complete = limit, True
    for folder in folders:
      mark = marks[folder.external_id]
      before = known.get(folder.external_id)
      if before is not None and before.mark == mark:
        continue
      if left <= 0 and (before is None or before.mark is None or not before.mark.complete):
        # Still on its way in, and there is no room for more of it this time.
        complete = False
        continue
      found = self._folder_changes(folder, mark, before, since, left)
      left -= len(found.messages)
      changed.append(found)
    return MailboxChanges(folders, changed, complete and all(f.complete for f in changed))

  def _folder_changes(self, folder: RemoteFolder, mark: FolderMark, before: KnownFolder | None, since: date, limit: int) -> FolderChanges:
    name = folder.external_id
    self._select(name)
    exists = number((self.conn.untagged_responses.get("EXISTS") or [b"0"])[-1])
    renumbered = before is not None and before.mark is not None and before.mark.uid_validity != mark.uid_validity
    known = before.uids if before is not None and not renumbered else frozenset()
    present = set(self._find("UNDELETED")) if known else set()
    # A list that doesn't match the folder's own count isn't the whole folder: then nothing is taken for deleted.
    whole = not known or len(present) >= exists or len(present) + len(self._find("DELETED")) >= exists
    wanted = [uid for uid in self._find("UNDELETED", "SINCE", imap_date(since)) if uid not in known]
    changed_since = before.mark.mod_seq if before is not None and before.mark is not None and not renumbered else None
    return FolderChanges(
      folder=folder,
      mark=mark,
      complete=len(wanted) <= limit and whole,
      renumbered=renumbered,
      vanished=frozenset(known - present) if whole else frozenset(),
      flags=self._flags(known & present, changed_since),
      messages=self.messages(folder, wanted[:limit]) if limit > 0 else [],
    )

  def _flags(self, uids: AbstractSet[int], since: int | None) -> dict[int, tuple[bool, bool]]:
    if not uids:
      return {}
    modifiers = [f"(CHANGEDSINCE {since})"] if since is not None and "CONDSTORE" in self.capabilities else []
    data = self._check(self.conn.uid("FETCH", "1:*", "(UID FLAGS)", *modifiers), "read what is unread")
    found = {}
    for item in fetched(data):
      uid = number(item.get("UID"))
      if uid in uids and "FLAGS" in item:
        flags = _flag_names(item["FLAGS"])
        found[uid] = ("\\Seen" not in flags, "\\Flagged" in flags)
    return found

  def messages(self, folder: RemoteFolder, uids: Sequence[int], *, with_text: bool | None = None) -> list[RemoteMessage]:
    self._select(folder.external_id)
    keep_text = folder.role not in WITHOUT_TEXT if with_text is None else with_text
    found: list[RemoteMessage] = []
    for start in range(0, len(uids), FETCH_BATCH):
      found += self._batch(folder, uids[start : start + FETCH_BATCH], keep_text)
    return found

  def _batch(self, folder: RemoteFolder, uids: Sequence[int], keep_text: bool) -> list[RemoteMessage]:
    header = f"BODY.PEEK[HEADER.FIELDS ({' '.join(HEADER_FIELDS)})]"
    spec = f"(UID FLAGS INTERNALDATE RFC822.SIZE BODYSTRUCTURE {header})"
    items = fetched(self._check(self.conn.uid("FETCH", ",".join(map(str, uids)), spec), "read messages"))
    by_uid = {number(item.get("UID")): item for item in items if "BODYSTRUCTURE" in item}
    trees = {uid: structure(item["BODYSTRUCTURE"]) for uid, item in by_uid.items()}
    texts = {uid: text_parts(tree) for uid, tree in trees.items()}
    data = self._sections({uid: tuple(p.section for p in parts) for uid, parts in texts.items()}) if keep_text else {}
    found = []
    for uid in uids:
      item = by_uid.get(uid)
      if item is None:
        continue
      raw = next((v for k, v in item.items() if k.startswith("BODY[HEADER") and isinstance(v, bytes)), b"")
      head = envelope(folder.name, uid, _flag_names(item.get("FLAGS")), raw)
      sections = data.get(uid, {})
      found.append(
        RemoteMessage(
          external_id=None,
          uid=uid,
          folders=frozenset({folder.external_id}),
          thread_ref=None,
          message_id=head.message_id,
          references=[*head.references, *([head.in_reply_to] if head.in_reply_to and head.in_reply_to not in head.references else [])],
          subject=head.subject,
          sender=head.sender,
          to=head.to,
          cc=head.cc,
          reply_to=head.reply_to,
          received_at=_received(item.get("INTERNALDATE")) or head.date or datetime.fromtimestamp(0, UTC),
          size=number(item.get("RFC822.SIZE")),
          unread=head.unread,
          flagged=head.flagged,
          automated=head.automated,
          content=compose(texts[uid], lambda part, s=sections: decode(_decoded(s.get(part.section, b""), part), part.charset)) if keep_text else None,
          attachments=attachments(trees[uid]),
        )
      )
    return found

  def _sections(self, wanted: dict[int, tuple[str, ...]]) -> dict[int, dict[str, bytes]]:
    """The texts of several messages at once: most mail is built in one of a few ways, so few requests are needed."""
    alike: dict[tuple[str, ...], list[int]] = {}
    for uid, sections in wanted.items():
      if sections:
        alike.setdefault(sections, []).append(uid)
    found: dict[int, dict[str, bytes]] = {}
    for sections, uids in alike.items():
      spec = " ".join(f"BODY.PEEK[{section}]<0.{MAX_PART_BYTES}>" for section in sections)
      for item in fetched(self._check(self.conn.uid("FETCH", ",".join(map(str, uids)), f"(UID {spec})"), "read messages")):
        parts = {section: item.get(f"BODY[{section}]<0>", item.get(f"BODY[{section}]")) for section in sections}
        found[number(item.get("UID"))] = {k: v for k, v in parts.items() if isinstance(v, bytes)}
    return found

  def read(self, folder: RemoteFolder, uid_validity: int | None, uids: Sequence[int]) -> list[RemoteMessage]:
    """These messages with their texts, whatever folder they are in."""
    self._select(folder.external_id)
    self._same_numbers(uid_validity)
    return self.messages(folder, uids, with_text=True)

  def before(self, folder: RemoteFolder, day: date, known: AbstractSet[int], limit: int) -> tuple[list[RemoteMessage], bool]:
    """The newest messages from before `day` that aren't known yet, and whether there are more."""
    uids = [u for u in self.search(folder.external_id, [Criterion("UNDELETED"), Criterion("BEFORE", imap_date(day))]) if u not in known]
    return self.messages(folder, uids[:limit], with_text=False), len(uids) > limit

  def matching(self, folder: RemoteFolder, words: str, limit: int) -> list[int]:
    return self.search(folder.external_id, [Criterion("UNDELETED"), Criterion("TEXT", words)])[:limit]

  def attachment(self, folder: str, uid_validity: int | None, uid: int, section: str, encoding: str | None) -> bytes | None:
    self._select(folder)
    self._same_numbers(uid_validity)
    data = self._check(self.conn.uid("FETCH", str(uid), f"(UID BODY.PEEK[{section}])"), "read the attachment")
    for item in fetched(data):
      value = item.get(f"BODY[{section}]")
      if isinstance(value, bytes):
        return _decoded(value, Part(section, "", encoding=encoding))
    return None

  def mark_seen(self, folder: str, uid_validity: int | None, uids: Sequence[int], *, unread: bool) -> None:
    self._check(self.conn.select(self._quoted(folder)), f"open {folder}")
    self._selected = None
    self._same_numbers(uid_validity)
    self._check(self.conn.uid("STORE", ",".join(map(str, uids)), "-FLAGS.SILENT" if unread else "+FLAGS.SILENT", "(\\Seen)"), "mark the message")

  def move(self, folder: str, uid_validity: int | None, uids: Sequence[int], to: str) -> dict[int, int]:
    """Moves these messages; returns their new uids. iCloud has no MOVE, so each is copied, and only once the copy is
    there is the original removed, by its own number: a plain EXPUNGE would take along whatever else is marked."""
    if "UIDPLUS" not in self.capabilities:
      raise MailProviderError("iCloud Mail can't move mail right now")
    self._check(self.conn.select(self._quoted(folder)), f"open {folder}")
    self._selected = None
    self._same_numbers(uid_validity)
    chosen = ",".join(map(str, uids))
    self.conn.untagged_responses.pop("COPYUID", None)
    self._check(self.conn.uid("COPY", chosen, self._quoted(to)), f"move it to {to}")
    copied = _copied((self.conn.untagged_responses.pop("COPYUID", None) or [b""])[-1])
    self._check(self.conn.uid("STORE", chosen, "+FLAGS.SILENT", "(\\Deleted)"), "remove the original")
    self._check(self.conn.uid("EXPUNGE", chosen), "remove the original")
    return copied

  def create(self, folder: str) -> None:
    self._check(self.conn.create(self._quoted(folder)), f"create {folder}")
    self._server_names.clear()

  def file_sent(self, raw: bytes, message_id: str) -> None:
    """Puts a copy in Sent, which sending through iCloud doesn't. Once, however often it is called."""
    sent = next((f for f in self.roles() if f.role == FolderRole.sent), None)
    if sent is not None and not self.search(sent.external_id, [Criterion("HEADER", f"Message-ID {message_id}")]):
      # All of it has to get there within the limit, which is set for questions and not for 25 MB of files.
      self.conn.sock.settimeout(FILING_TIMEOUT_SECONDS)
      self.append(sent.external_id, ["\\Seen"], raw)

  def _same_numbers(self, uid_validity: int | None) -> None:
    """A uid means another message once the folder is renumbered, so nothing is read or changed by an old one."""
    now = number((self.conn.untagged_responses.get("UIDVALIDITY") or [b"0"])[-1])
    if uid_validity is None or now != uid_validity:
      raise MailProviderError("The folder changed at iCloud; it is being read again")


def _copied(answer: object) -> dict[int, int]:
  """COPYUID: "the folder's validity, the old uids, the new ones", each list like 3,5:7."""
  words = answer.decode().split() if isinstance(answer, bytes) else []
  if len(words) != 3:
    return {}

  def numbers(uids: str) -> list[int]:
    found: list[int] = []
    for piece in uids.split(","):
      first, _, last = piece.partition(":")
      found += range(int(first), int(last or first) + 1)
    return found

  return dict(zip(numbers(words[1]), numbers(words[2]), strict=True))


def _statuses(data: Sequence[object]) -> list[tuple[str, FolderMark]]:
  """(the server's name of the folder, its mark) for each STATUS line. A name may be quoted, bare or sent as counted bytes."""
  found = []
  for item in data:
    line = b" ".join(item) if isinstance(item, tuple) else item
    if not isinstance(line, bytes) or b"(" not in line:
      continue
    # The name in front may hold anything, also parentheses.
    split = line.rindex(b"(")
    words = line[split + 1 :].rstrip(b") \r\n").split()
    values = {words[i].decode().upper(): int(words[i + 1]) for i in range(0, len(words) - 1, 2)}
    if {"UIDVALIDITY", "UIDNEXT", "MESSAGES"} <= values.keys():
      name = line[:split].strip().decode("utf-8", "replace").strip('"').replace('\\"', '"').replace("\\\\", "\\")
      found.append((name, FolderMark(values["UIDVALIDITY"], values["UIDNEXT"], values["MESSAGES"], values.get("HIGHESTMODSEQ") or None)))
  return found


def signed_in(username: str, password: str) -> SyncMailbox:
  return SyncMailbox(username, password)


def as_provider_error(error: Exception) -> MailProviderError:
  if isinstance(error, MailProviderError):
    return error
  if isinstance(error, MailboxAuthError):
    return MailAuthError("iCloud no longer accepts the app-specific password")
  return MailProviderError("iCloud Mail didn't answer")


# What can come out of a call to the mailbox; imaplib raises its own kinds beside ours.
MAILBOX_ERRORS = (imaplib.IMAP4.error, OSError)


def _flag_names(value: object) -> frozenset[str]:
  return frozenset(f.decode("ascii", "replace") for f in value if isinstance(f, bytes)) if isinstance(value, list) else frozenset()


def _received(value: object) -> datetime | None:
  if not isinstance(value, bytes):
    return None
  try:
    return datetime.strptime(value.decode().strip(), "%d-%b-%Y %H:%M:%S %z")
  except ValueError:
    return None


def _decoded(data: bytes, part: Part) -> bytes:
  if part.encoding == "base64":
    # Cut at the size limit, or with line noise in it: read what is whole.
    clean = bytes(b for b in data if b in _BASE64)
    return base64.b64decode(clean[: len(clean) - len(clean) % 4] if b"=" not in clean else clean + b"=" * (-len(clean) % 4))
  if part.encoding == "quoted-printable":
    return quopri.decodestring(data)
  return data


_BASE64 = frozenset(b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=")
