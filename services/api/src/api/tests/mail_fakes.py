"""In-memory stand-ins for iCloud Mail, answering the way imaplib hands answers over, and for Gmail's API over httpx."""

import base64
import imaplib
import json
import re
import smtplib
from dataclasses import dataclass, field
from datetime import UTC, datetime
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from itertools import count
from typing import Any
from unittest.mock import MagicMock
from urllib.parse import parse_qs

import httpx

HEADERS_END = b"\r\n\r\n"


def mail(
  subject: str = "Hello",
  *,
  sender: str = "Anna Berg <anna@example.com>",
  to: str = "me@icloud.com",
  message_id: str | None = None,
  references: str | None = None,
  in_reply_to: str | None = None,
  text: str | None = "Hi there",
  html: str | None = None,
  attachments: tuple[tuple[str, str, bytes], ...] = (),
  headers: dict[str, str] | None = None,
) -> bytes:
  message = EmailMessage(policy=policy.SMTP)
  message["From"], message["To"], message["Subject"] = sender, to, subject
  for name, value in {"Message-ID": message_id, "References": references, "In-Reply-To": in_reply_to, **(headers or {})}.items():
    if value:
      message[name] = value
  if text is not None:
    message.set_content(text)
  if html is not None:
    message.add_alternative(html, subtype="html") if text is not None else message.set_content(html, subtype="html")
  for name, content_type, data in attachments:
    main, _, sub = content_type.partition("/")
    message.add_attachment(data, maintype=main, subtype=sub, filename=name)
  return message.as_bytes()


@dataclass
class StoredMail:
  uid: int
  raw: bytes
  received: datetime
  flags: set[str]
  mod_seq: int


@dataclass
class FakeFolder:
  flags: str = ""
  validity: int = 1
  next_uid: int = 1
  mails: dict[int, StoredMail] = field(default_factory=dict)


class FakeICloud:
  """The server. `connection()` is what imaplib's IMAP4_SSL is to the real one."""

  def __init__(self) -> None:
    self.folders: dict[str, FakeFolder] = {
      "INBOX": FakeFolder(),
      "Sent Messages": FakeFolder("\\Sent"),
      "Drafts": FakeFolder(),
      "Junk": FakeFolder(),
      "Deleted Messages": FakeFolder("\\Trash"),
      "Archive": FakeFolder(),
      "Home/Bills (old)": FakeFolder(),
    }
    self.mod_seq = 10
    self.password = "abcd-efgh-ijkl-mnop"
    self.commands: list[tuple[str, ...]] = []
    # A search that finds everything answers with only this many, as when the server is cut off.
    self.answers_only: int | None = None
    self.down = False
    self.breaks_before_expunge = False

  def add(self, folder: str, raw: bytes, received: datetime, *flags: str) -> int:
    into = self.folders[folder]
    uid = into.next_uid
    into.next_uid += 1
    self.mod_seq += 1
    into.mails[uid] = StoredMail(uid, raw, received, set(flags), self.mod_seq)
    return uid

  def flag(self, folder: str, uid: int, flag: str, *, on: bool = True) -> None:
    stored = self.folders[folder].mails[uid]
    (stored.flags.add if on else stored.flags.discard)(flag)
    self.mod_seq += 1
    stored.mod_seq = self.mod_seq

  def expunge(self, folder: str, uid: int) -> StoredMail:
    self.mod_seq += 1
    return self.folders[folder].mails.pop(uid)

  def move(self, folder: str, uid: int, to: str) -> int:
    stored = self.expunge(folder, uid)
    return self.add(to, stored.raw, stored.received, *stored.flags)

  def renumber(self, folder: str) -> None:
    changing = self.folders[folder]
    changing.validity += 1
    # Backwards, so every number the folder had now means another mail.
    changing.mails = {new: StoredMail(new, m.raw, m.received, m.flags, m.mod_seq) for uid, m in changing.mails.items() for new in [changing.next_uid - uid]}


class FakeConnection:
  capabilities = ("IMAP4REV1", "CONDSTORE", "LIST-STATUS", "UIDPLUS")

  def __init__(self, server: FakeICloud) -> None:
    self.server = server
    self.selected: FakeFolder | None = None
    self.sock = MagicMock()
    self.readonly = True
    self.untagged_responses: dict[str, list[bytes]] = {}
    self.literal: bytes | None = None

  def login(self, _username: str, password: str) -> None:
    if self.server.down:
      raise OSError("no route")
    if password != self.server.password:
      raise imaplib.IMAP4.error("authentication failed")
    self.server.commands.append(("LOGIN",))

  def logout(self) -> None:
    self.server.commands.append(("LOGOUT",))

  def _listed(self) -> tuple[str, list[Any]]:
    return "OK", [f'({f.flags}) "/" "{name}"'.encode() for name, f in self.server.folders.items()]

  def __getattr__(self, name: str) -> Any:
    if name == "list":
      return self._listed
    raise AttributeError(name)

  def _simple_command(self, _command: str, *_args: str) -> tuple[str, list[Any]]:
    self.untagged_responses["STATUS"] = [d for name in self.server.folders for d in self.status(f'"{name}"', "")[1]]
    return "OK", [b"done"]

  def _folder(self, quoted: str) -> FakeFolder | None:
    return self.server.folders.get(quoted.strip('"'))

  def status(self, name: str, _items: str) -> tuple[str, list[Any]]:
    folder = self._folder(name)
    if folder is None:
      return "NO", [b"no such folder"]
    seq = max((m.mod_seq for m in folder.mails.values()), default=1)
    numbers = f"(MESSAGES {len(folder.mails)} UIDNEXT {folder.next_uid} UIDVALIDITY {folder.validity} HIGHESTMODSEQ {seq})"
    return "OK", [f"{name} {numbers}".encode()]

  def select(self, name: str, readonly: bool = False) -> tuple[str, list[Any]]:
    folder = self._folder(name)
    if folder is None:
      return "NO", [b"no such folder"]
    self.selected, self.readonly = folder, readonly
    self.untagged_responses = {"EXISTS": [str(len(folder.mails)).encode()], "UIDVALIDITY": [str(folder.validity).encode()]}
    return "OK", [str(len(folder.mails)).encode()]

  def uid(self, command: str, *args: str) -> tuple[str, list[Any]]:
    assert self.selected is not None
    self.server.commands.append((command, *args))
    if command == "SEARCH":
      return self._search(list(args))
    if command == "STORE":
      assert not self.readonly, "the folder was opened to be read"
      for uid in map(int, args[0].split(",")):
        stored = self.selected.mails.get(uid)
        if stored:
          (stored.flags.discard if args[1].startswith("-") else stored.flags.add)(args[2].strip("()"))
          self.server.mod_seq += 1
          stored.mod_seq = self.server.mod_seq
      return "OK", [None]
    if command == "COPY":
      into = self._folder(args[1])
      if into is None:
        return "NO", [b"no such folder"]
      name = args[1].strip('"')
      uids = [uid for uid in map(int, args[0].split(",")) if uid in self.selected.mails]
      new = [self.server.add(name, m.raw, m.received, *m.flags) for m in (self.selected.mails[uid] for uid in uids)]
      self.untagged_responses["COPYUID"] = [f"{into.validity} {','.join(map(str, uids))} {','.join(map(str, new))}".encode()]
      return "OK", [b"done"]
    if command == "EXPUNGE":
      if self.server.breaks_before_expunge:
        raise OSError("gone")
      for uid in map(int, args[0].split(",")):
        if "\\Deleted" in self.selected.mails[uid].flags:
          self.selected.mails.pop(uid)
          self.server.mod_seq += 1
      return "OK", [None]
    return self._fetch(*args)

  def create(self, name: str) -> tuple[str, list[Any]]:
    self.server.folders[name.strip('"')] = FakeFolder()
    return "OK", [b"done"]

  def append(self, name: str, flags: str, _at: None, raw: bytes) -> tuple[str, list[Any]]:
    self.server.add(name.strip('"'), raw, datetime.now(UTC), *flags.strip("()").split())
    return "OK", [b"done"]

  def _search(self, args: list[str]) -> tuple[str, list[Any]]:
    assert self.selected is not None
    literal, self.literal = self.literal, None
    if args[0] == "CHARSET":
      args = args[2:]
    keys: list[tuple[str, str]] = []
    while args:
      key = args.pop(0)
      if key == "HEADER":
        assert args.pop(0) == "Message-ID"
      takes = key in ("SINCE", "BEFORE", "TEXT", "HEADER")
      keys.append((key, (literal.decode() if literal is not None else args.pop(0).strip('"')) if takes else ""))

    def matches(m: StoredMail) -> bool:
      return all(_matches(m, key, value) for key, value in keys)

    found = sorted(uid for uid, m in self.selected.mails.items() if matches(m))
    if self.server.answers_only is not None:
      found = found[: self.server.answers_only]
    return "OK", [" ".join(map(str, found)).encode()]

  def _fetch(self, uids: str, spec: str, *modifiers: str) -> tuple[str, list[Any]]:
    assert self.selected is not None
    wanted = self.selected.mails.values() if uids == "1:*" else [m for u in uids.split(",") if (m := self.selected.mails.get(int(u)))]
    since = int(re.sub(r"\D", "", modifiers[0])) if modifiers else 0
    answer: list[Any] = []
    for number, m in enumerate(wanted, start=1):
      if m.mod_seq <= since:
        continue
      pieces: list[Any] = [f"{number} (UID {m.uid} FLAGS ({' '.join(sorted(m.flags))})".encode()]
      parsed = BytesParser(policy=policy.default).parsebytes(m.raw)
      if "INTERNALDATE" in spec:
        pieces[-1] += f' INTERNALDATE "{m.received:%d-%b-%Y %H:%M:%S} +0000" RFC822.SIZE {len(m.raw)} BODYSTRUCTURE {_structure(parsed)}'.encode()
      for section, partial in re.findall(r"BODY\.PEEK\[([^\]]*)\](<[^>]*>)?", spec):
        data = m.raw.split(HEADERS_END, 1)[0] + HEADERS_END if section.startswith("HEADER") else _section(parsed, section)
        name = f"BODY[{section}]" + ("<0>" if partial else "")
        pieces[-1] = (pieces[-1] + f" {name} {{{len(data)}}}".encode(), data)
        pieces.append(b"")
      pieces[-1] += b")"
      answer += pieces
    return "OK", answer or [None]


def _matches(m: StoredMail, key: str, value: str) -> bool:
  if key in ("DELETED", "UNDELETED"):
    return ("\\Deleted" in m.flags) == (key == "DELETED")
  if key in ("SINCE", "BEFORE"):
    day = datetime.strptime(value, "%d-%b-%Y").date()
    return m.received.date() >= day if key == "SINCE" else m.received.date() < day
  if key in ("TEXT", "HEADER"):
    return value.lower() in m.raw.decode("utf-8", "replace").lower()
  return key == "ALL"


def _quoted(value: str | None) -> str:
  return "NIL" if value is None else '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _structure(part: Any) -> str:
  if part.is_multipart() and part.get_content_maintype() == "multipart":
    return f"({''.join(_structure(p) for p in part.iter_parts())} {_quoted(part.get_content_subtype())} NIL NIL NIL NIL)"
  params = " ".join(f"{_quoted(k)} {_quoted(v)}" for k, v in part["content-type"].params.items()) if part["content-type"] else ""
  disposition = part.get_content_disposition()
  name = part.get_filename()
  told = "NIL" if disposition is None else f"({_quoted(disposition)} {f'({_quoted("filename")} {_quoted(name)})' if name else 'NIL'})"
  size = len(part.get_payload().encode("utf-8", "surrogateescape"))
  lines = " 3" if part.get_content_maintype() == "text" else ""
  fields = (part.get_content_maintype(), part.get_content_subtype())
  encoding = part.get("content-transfer-encoding", "7bit")
  shape = f"({params})" if params else "NIL"
  return f"({_quoted(fields[0])} {_quoted(fields[1])} {shape} {_quoted(part.get('content-id'))} NIL {_quoted(encoding)} {size}{lines} NIL {told} NIL NIL)"


def _section(message: Any, section: str) -> bytes:
  part = message
  if message.is_multipart():
    for number in section.split("."):
      part = list(part.iter_parts())[int(number) - 1]
  return part.get_payload().encode("utf-8", "surrogateescape")


@dataclass
class GmailMail:
  id: str
  thread_id: str
  raw: bytes
  received: datetime
  labels: set[str]


class FakeGmail:
  def __init__(self, email: str = "me@gmail.com") -> None:
    self.email = email
    self.mails: dict[str, GmailMail] = {}
    self.log: list[dict[str, Any]] = []
    self.history_id = 100
    self.oldest_history = 0
    self.own_labels: dict[str, str] = {}
    self.scope = "openid email https://www.googleapis.com/auth/gmail.modify"
    self.requests: list[str] = []
    # Path prefix -> (status, body), instead of answering.
    self.failures: dict[str, tuple[int, str]] = {}
    self.signed_out = False
    self.revoked: list[str] = []
    self.page_size = 500
    self.drafts: dict[str, tuple[bytes, str | None]] = {}
    # Sends, but the answer never arrives, this many times.
    self.loses_answers = 0
    self._ids = count(1)

  def _record(self, **change: Any) -> None:
    self.history_id += 1
    self.log.append({"id": str(self.history_id), **change})

  def add(self, raw: bytes, received: datetime, *labels: str, thread: str | None = None) -> str:
    message_id = f"m{next(self._ids)}"
    self.mails[message_id] = GmailMail(message_id, thread or f"t{message_id}", raw, received, set(labels))
    self._record(messagesAdded=[{"message": {"id": message_id}}])
    return message_id

  def label(self, message_id: str, *labels: str, on: bool = True) -> None:
    (self.mails[message_id].labels.update if on else self.mails[message_id].labels.difference_update)(labels)
    self._record(**{"labelsAdded" if on else "labelsRemoved": [{"message": {"id": message_id}, "labelIds": list(labels)}]})

  def delete(self, message_id: str) -> None:
    del self.mails[message_id]
    self._record(messagesDeleted=[{"message": {"id": message_id}}])

  def transport(self) -> httpx.MockTransport:
    return httpx.MockTransport(self._handle)

  def count(self, path: str) -> int:
    return sum(1 for r in self.requests if re.fullmatch(path, r))

  def _handle(self, request: httpx.Request) -> httpx.Response:
    if request.url.host == "oauth2.googleapis.com":
      if request.url.path == "/revoke":
        self.revoked.append(parse_qs(request.content.decode())["token"][0])
        return httpx.Response(200)
      if self.signed_out:
        return httpx.Response(400, json={"error": "invalid_grant"})
      return httpx.Response(200, json={"access_token": "access", "refresh_token": "refresh", "scope": self.scope})
    path = request.url.path.removeprefix("/upload").removeprefix("/gmail/v1/users/me")
    asked = f"?{request.url.params['format']}" if "format" in request.url.params else ""
    self.requests.append(f"{request.method} {path}{asked}")
    for prefix, (status, body) in self.failures.items():
      if path.startswith(prefix):
        return httpx.Response(status, text=body)
    params = request.url.params
    if path == "/profile":
      return httpx.Response(200, json={"emailAddress": self.email, "historyId": str(self.history_id)})
    if path == "/labels":
      system = [{"id": i, "name": i, "type": "system"} for i in ("INBOX", "SENT", "DRAFT", "SPAM", "TRASH", "UNREAD", "STARRED", "CATEGORY_UPDATES")]
      return httpx.Response(200, json={"labels": [*system, *({"id": i, "name": n, "type": "user"} for i, n in self.own_labels.items())]})
    if path == "/history":
      return self._history(int(params["startHistoryId"]))
    if path == "/messages/batchModify":
      body = json.loads(request.content)
      for message_id in body["ids"]:
        if body.get("addLabelIds"):
          self.label(message_id, *body["addLabelIds"])
        if body.get("removeLabelIds"):
          self.label(message_id, *body["removeLabelIds"], on=False)
      return httpx.Response(204)
    if path == "/drafts":
      # Only as an upload: the plain call takes a few MB at most.
      assert request.url.path.startswith("/upload/")
      assert request.url.params["uploadType"] == "multipart"
      boundary = request.headers["Content-Type"].removeprefix("multipart/related; boundary=").encode()
      _, about, raw, _ = request.content.split(b"--" + boundary)
      assert raw.startswith(b"\r\nContent-Type: message/rfc822\r\n\r\n")
      message = json.loads(about.split(b"\r\n\r\n", 1)[1])["message"]
      self.drafts[f"d{next(self._ids)}"] = (raw.split(b"\r\n\r\n", 1)[1].removesuffix(b"\r\n"), message.get("threadId"))
      return httpx.Response(200, json={"id": list(self.drafts)[-1]})
    if path == "/drafts/send":
      draft = self.drafts.pop(json.loads(request.content)["id"], None)
      if draft is None:
        return httpx.Response(404, json={})
      sent = self.add(draft[0], datetime.now(UTC), "SENT", thread=draft[1])
      if self.loses_answers:
        self.loses_answers -= 1
        raise httpx.ReadTimeout("no answer")
      return httpx.Response(200, json={"id": sent})
    if match := re.fullmatch(r"/drafts/(\w+)", path):
      return httpx.Response(204 if self.drafts.pop(match[1], None) else 404)
    if path == "/messages":
      return self._list(params)
    if match := re.fullmatch(r"/messages/([^/]+)/attachments/(.+)", path):
      part = _gmail_parts(self.mails[match[1]].raw)[match[2]]
      return httpx.Response(200, json={"data": _b64(part.get_payload(decode=True))})
    if match := re.fullmatch(r"/messages/([^/]+)", path):
      found = self.mails.get(match[1])
      return httpx.Response(404, json={}) if found is None else httpx.Response(200, json=_gmail_json(found, whole=params["format"] == "full"))
    return httpx.Response(404, json={})

  def _history(self, since: int) -> httpx.Response:
    if since < self.oldest_history:
      return httpx.Response(404, json={"error": {"code": 404}})
    records = [r for r in self.log if int(r["id"]) > since]
    return httpx.Response(200, json={"history": records, "historyId": str(self.history_id)})

  def _list(self, params: httpx.QueryParams) -> httpx.Response:
    query = params.get("q", "")
    found = sorted(self.mails.values(), key=lambda m: m.received, reverse=True)
    if match := re.search(r"after:(\d+)", query):
      found = [m for m in found if m.received.timestamp() >= int(match[1])]
    if match := re.search(r"before:(\d+)", query):
      found = [m for m in found if m.received.timestamp() < int(match[1])]
    if match := re.search(r"rfc822msgid:(\S+)", query):
      found = [m for m in found if f"<{match[1]}>".encode() in m.raw and "SENT" in m.labels]
      query = ""
    for word in re.findall(r"(?:^|\s)([a-zåäö]+)(?=\s|$)", query):
      found = [m for m in found if word in m.raw.decode("utf-8", "replace").lower()]
    for label in re.findall(r"-in:(\w+)", query):
      found = [m for m in found if {"drafts": "DRAFT"}.get(label, label.upper()) not in m.labels]
    if label := params.get("labelIds"):
      found = [m for m in found if label in m.labels]
    size = min(int(params["maxResults"]), self.page_size)
    start = int(params.get("pageToken", 0))
    more = {"nextPageToken": str(start + size)} if start + size < len(found) else {}
    return httpx.Response(200, json={"messages": [{"id": m.id, "threadId": m.thread_id} for m in found[start : start + size]], **more})


def _b64(data: bytes) -> str:
  return base64.urlsafe_b64encode(data).decode().rstrip("=")


def _gmail_parts(raw: bytes) -> dict[str, Any]:
  found: dict[str, Any] = {}

  def walk(part: Any, section: str) -> None:
    found[section] = part
    if part.get_content_maintype() == "multipart":
      for number, child in enumerate(part.iter_parts()):
        walk(child, f"{section}.{number}" if section else str(number))

  walk(BytesParser(policy=policy.default).parsebytes(raw), "")
  return found


def _gmail_json(m: GmailMail, *, whole: bool) -> dict[str, Any]:
  def payload(part: Any, section: str) -> dict[str, Any]:
    made: dict[str, Any] = {
      "partId": section,
      "mimeType": part.get_content_type(),
      "filename": part.get_filename() or "",
      "headers": [{"name": k, "value": str(v)} for k, v in part.items()],
      "body": {"size": 0},
    }
    if part.get_content_maintype() == "multipart":
      made["parts"] = [payload(child, f"{section}.{i}" if section else str(i)) for i, child in enumerate(part.iter_parts())]
    else:
      data = part.get_payload(decode=True)
      made["body"] = {"size": len(data), **({"attachmentId": section} if part.get_filename() else {"data": _b64(data)})}
    return made

  tree = payload(BytesParser(policy=policy.default).parsebytes(m.raw), "")
  if not whole:
    tree = {"mimeType": tree["mimeType"], "headers": tree["headers"]}
  return {
    "id": m.id,
    "snippet": "It&#39;s Gmail&#39;s words",
    "threadId": m.thread_id,
    "labelIds": sorted(m.labels),
    "internalDate": str(int(m.received.timestamp() * 1000)),
    "sizeEstimate": len(m.raw),
    "payload": tree,
  }


class FakeSmtp:
  """iCloud's server for sending; `connection()` stands in for smtplib.SMTP."""

  def __init__(self, password: str) -> None:
    self.password = password
    self.sent: list[tuple[str, list[str], bytes]] = []
    self.refuses: dict[str, tuple[int, bytes]] = {}
    self.unreachable = False
    # Takes the text, or not, and is gone before it says so.
    self.breaks_while_sending = False

  def connection(self, *_: Any, **__: Any) -> "FakeSmtpConnection":
    if self.unreachable:
      raise OSError("no route")
    return FakeSmtpConnection(self)


class FakeSmtpConnection:
  def __init__(self, server: FakeSmtp) -> None:
    self.server = server
    self.sender = ""
    self.recipients: list[str] = []
    self.sock = None

  def starttls(self, context: Any) -> None:
    assert context.check_hostname

  def login(self, _username: str, password: str) -> None:
    if password != self.server.password:
      raise smtplib.SMTPAuthenticationError(535, b"no")

  def mail(self, sender: str) -> tuple[int, bytes]:
    self.sender = sender
    return 250, b"ok"

  def rcpt(self, recipient: str) -> tuple[int, bytes]:
    self.recipients.append(recipient)
    return self.server.refuses.get(recipient, (250, b"ok"))

  def data(self, raw: bytes) -> tuple[int, bytes]:
    if self.server.breaks_while_sending:
      raise smtplib.SMTPServerDisconnected("gone")
    self.server.sent.append((self.sender, self.recipients, raw))
    return 250, b"ok"

  def close(self) -> None:
    pass
