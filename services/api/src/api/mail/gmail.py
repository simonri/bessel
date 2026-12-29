"""Gmail over its own API: what changed since last time, messages in parts, and marking as read."""

import base64
import html
import json
from collections.abc import Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import uuid4

import anyio
import httpx

from api.calendars.google import TOKEN_URL
from api.mail.content import MAX_PART_BYTES, Part, attachments, compose, decode, text_parts
from api.mail.messages import envelope
from api.mail.provider import MailAuthError, MailBusyError, MailProviderError, MailRefusedError, MailSetupError, RemoteFolder, RemoteMessage
from api.models.mail import FolderRole
from api.settings import settings

API_URL = "https://gmail.googleapis.com/gmail/v1/users/me"
UPLOAD_URL = "https://gmail.googleapis.com/upload/gmail/v1/users/me"
# Reads, labels, drafts and sends, but can't delete for good.
MAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify"
SCOPES = f"openid email {MAIL_SCOPE}"
UNREAD, STARRED = "UNREAD", "STARRED"
# Gmail has no archive label: archived is what is in none of the others.
ARCHIVE = "bessel:archive"
ROLES = {
  "INBOX": FolderRole.inbox,
  "SENT": FolderRole.sent,
  "DRAFT": FolderRole.drafts,
  "SPAM": FolderRole.junk,
  "TRASH": FolderRole.trash,
}
# Google counts what a user's requests cost: 6 000 units a minute, of which a whole message takes 60 and its headers 20.
MESSAGE_COST, HEADERS_COST = 60, 20
PARALLEL = 10
MAX_ATTEMPTS = 3


class HistoryGoneError(MailProviderError):
  """Gmail no longer has the changes since the last sync, so everything has to be compared."""


@dataclass(frozen=True)
class Change:
  kind: Literal["added", "deleted", "labels_added", "labels_removed"]
  message_id: str
  labels: frozenset[str] = frozenset()


@dataclass(frozen=True)
class HistoryRecord:
  id: int
  changes: list[Change]


@dataclass(frozen=True)
class Profile:
  email: str
  history_id: int


def folders_from(labels: Sequence[str]) -> frozenset[str]:
  """The folders a message with these labels is in. Trash and junk hide it from the others, as Gmail does."""
  found = set(labels) - {UNREAD, STARRED}
  for only in ("TRASH", "SPAM"):
    if only in found:
      return frozenset({only})
  return frozenset(found) if found & ROLES.keys() else frozenset({*found, ARCHIVE})


def _data(value: str) -> bytes:
  return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _header(payload: dict[str, Any], name: str) -> str | None:
  return next((h.get("value") for h in payload.get("headers", []) if h.get("name", "").lower() == name), None)


def _charset(content_type: str | None) -> str | None:
  for piece in (content_type or "").split(";")[1:]:
    key, _, value = piece.partition("=")
    if key.strip().lower() == "charset":
      return value.strip().strip('"')
  return None


def part_tree(payload: dict[str, Any]) -> Part:
  disposition = (_header(payload, "content-disposition") or "").lower()
  content_type = payload.get("mimeType", "text/plain").lower()
  # A forwarded message is one attachment, whatever is inside it.
  children = [] if content_type == "message/rfc822" else [part_tree(p) for p in payload.get("parts", [])]
  return Part(
    section=payload.get("partId", ""),
    content_type=content_type,
    size=payload.get("body", {}).get("size", 0),
    charset=_charset(_header(payload, "content-type")),
    name=payload.get("filename") or None,
    content_id=(_header(payload, "content-id") or "").strip().strip("<>") or None,
    attached=disposition.startswith("attachment"),
    children=children,
  )


def _payloads(payload: dict[str, Any]) -> dict[str, dict[str, Any]]:
  found = {payload.get("partId", ""): payload}
  for part in payload.get("parts", []):
    found |= _payloads(part)
  return found


class GmailClient:
  def __init__(self, http: httpx.AsyncClient, refresh_token: str) -> None:
    self.http = http
    self._refresh_token = refresh_token
    self._access_token: str | None = None

  async def _token(self) -> str:
    if self._access_token is None:
      try:
        response = await self.http.post(
          TOKEN_URL,
          data={
            "grant_type": "refresh_token",
            "refresh_token": self._refresh_token,
            "client_id": settings.GOOGLE_OAUTH_CLIENT_ID,
            "client_secret": settings.GOOGLE_OAUTH_CLIENT_SECRET,
          },
        )
      except httpx.HTTPError as error:
        raise MailProviderError("Google didn't answer") from error
      if response.status_code in (400, 401) and "invalid_grant" in response.text:
        raise MailAuthError("Google no longer accepts the sign-in")
      if response.status_code != 200:
        raise MailProviderError(f"Google answered {response.status_code} to the sign-in")
      self._access_token = response.json()["access_token"]
    return self._access_token

  async def _request(self, method: str, path: str, *, base: str = API_URL, content_type: str | None = None, **options: Any) -> httpx.Response:
    for attempt in range(1, MAX_ATTEMPTS + 1):
      token = await self._token()
      try:
        response = await self.http.request(
          method, f"{base}{path}", headers={"Authorization": f"Bearer {token}", **({"Content-Type": content_type} if content_type else {})}, **options
        )
      except httpx.HTTPError as failure:
        raise MailProviderError("Gmail didn't answer") from failure
      if response.status_code < 400 or response.status_code == 404:
        return response
      if response.status_code == 401 and attempt == 1:
        self._access_token = None
        continue
      if response.status_code >= 500 and attempt < MAX_ATTEMPTS:
        await anyio.sleep(attempt)
        continue
      error = _error(response)
      if isinstance(error, MailBusyError) and attempt < MAX_ATTEMPTS:
        await anyio.sleep(attempt)
        continue
      raise error
    raise MailProviderError("Gmail didn't answer")

  async def _get(self, path: str, **params: Any) -> dict[str, Any]:
    response = await self._request("GET", path, params=params)
    if response.status_code == 404:
      raise MailProviderError("Gmail couldn't find that")
    return response.json()

  async def profile(self) -> Profile:
    body = await self._get("/profile")
    return Profile(body["emailAddress"].lower(), int(body["historyId"]))

  async def folders(self) -> list[RemoteFolder]:
    labels = (await self._get("/labels")).get("labels", [])
    own = [RemoteFolder(label["id"], label["name"], None) for label in labels if label.get("type") == "user"]
    system = [RemoteFolder(label["id"], role.capitalize(), role) for label in labels if (role := ROLES.get(label["id"])) is not None]
    return [*system, RemoteFolder(ARCHIVE, "Archive", FolderRole.archive), *own]

  async def list_ids(self, query: str | None = None, *, label: str | None = None, page: str | None = None, limit: int = 500) -> tuple[list[str], str | None]:
    params: dict[str, Any] = {"maxResults": limit, "includeSpamTrash": "true"}
    params |= {k: v for k, v in {"q": query, "labelIds": label, "pageToken": page}.items() if v}
    body = await self._get("/messages", **params)
    return [m["id"] for m in body.get("messages", [])], body.get("nextPageToken")

  async def all_ids(self, query: str, *, label: str | None = None) -> set[str]:
    found: set[str] = set()
    page: str | None = None
    while True:
      ids, page = await self.list_ids(query, label=label, page=page)
      found |= set(ids)
      if page is None:
        return found

  async def history(self, since: int, page: str | None = None) -> tuple[list[HistoryRecord], int, str | None]:
    """The changes after `since`, oldest first, Gmail's place now, and the next page."""
    params: dict[str, Any] = {"startHistoryId": since, "maxResults": 500, **({"pageToken": page} if page else {})}
    response = await self._request("GET", "/history", params=params)
    if response.status_code == 404:
      raise HistoryGoneError("Gmail's change log no longer reaches back to the last sync")
    body = response.json()
    records = []
    for record in body.get("history", []):
      changes = [Change("added", m["message"]["id"]) for m in record.get("messagesAdded", [])]
      changes += [Change("labels_added", m["message"]["id"], frozenset(m["labelIds"])) for m in record.get("labelsAdded", [])]
      changes += [Change("labels_removed", m["message"]["id"], frozenset(m["labelIds"])) for m in record.get("labelsRemoved", [])]
      changes += [Change("deleted", m["message"]["id"]) for m in record.get("messagesDeleted", [])]
      records.append(HistoryRecord(int(record["id"]), changes))
    return records, int(body["historyId"]), body.get("nextPageToken")

  async def message(self, message_id: str, *, headers_only: bool = False) -> RemoteMessage | None:
    """None when it is gone: deleted between being listed and being read. With only the headers it costs a third, but
    then the text and which files came along aren't known."""
    response = await self._request("GET", f"/messages/{message_id}", params={"format": "metadata" if headers_only else "full"})
    if response.status_code == 404:
      return None
    body = response.json()
    payload = body.get("payload", {})
    tree = part_tree(payload)
    texts = [] if headers_only else text_parts(tree)
    by_section = _payloads(payload)
    data = {part.section: await self._part_data(message_id, by_section[part.section]) for part in texts}
    # The API gives the headers decoded; one line each, as they came.
    raw = "".join(f"{h['name']}: {' '.join(str(h.get('value', '')).split())}\r\n" for h in payload.get("headers", []))
    labels = body.get("labelIds", [])
    flags = frozenset({*([] if UNREAD in labels else ["\\Seen"]), *(["\\Flagged"] if STARRED in labels else [])})
    head = envelope("", 0, flags, raw.encode("utf-8", "replace") + b"\r\n")
    return RemoteMessage(
      external_id=body["id"],
      uid=None,
      folders=folders_from(labels),
      thread_ref=body["threadId"],
      message_id=head.message_id,
      references=[*head.references, *([head.in_reply_to] if head.in_reply_to and head.in_reply_to not in head.references else [])],
      subject=head.subject,
      sender=head.sender,
      to=head.to,
      cc=head.cc,
      reply_to=head.reply_to,
      received_at=datetime.fromtimestamp(int(body.get("internalDate", 0)) / 1000, UTC),
      size=body.get("sizeEstimate", 0),
      unread=head.unread,
      flagged=head.flagged,
      automated=head.automated,
      content=None if headers_only else compose(texts, lambda part: decode(data[part.section], part.charset)),
      attachments=[] if headers_only else attachments(tree),
      labels=frozenset(labels),
      preview=html.unescape(body.get("snippet", "")),
    )

  async def messages(self, ids: Sequence[str], *, headers_only: bool = False) -> list[RemoteMessage]:
    found: dict[str, RemoteMessage] = {}
    limiter = anyio.CapacityLimiter(PARALLEL)

    async def fetch(message_id: str) -> None:
      async with limiter:
        message = await self.message(message_id, headers_only=headers_only)
      if message is not None:
        found[message_id] = message

    try:
      async with anyio.create_task_group() as group:
        for message_id in ids:
          group.start_soon(fetch, message_id)
    except* MailProviderError as errors:
      # The most telling one: a refused sign-in matters more than the requests that stopped with it.
      raise _first(errors) from None
    return [found[i] for i in ids if i in found]

  async def _part_data(self, message_id: str, payload: dict[str, Any]) -> bytes:
    body = payload.get("body", {})
    if "data" in body:
      return _data(body["data"])
    if "attachmentId" in body and body.get("size", 0) <= MAX_PART_BYTES:
      return _data((await self._get(f"/messages/{message_id}/attachments/{body['attachmentId']}"))["data"])
    return b""

  async def attachment(self, message_id: str, section: str) -> bytes | None:
    """Attachment ids change with every read of the message, so it is read again first."""
    response = await self._request("GET", f"/messages/{message_id}", params={"format": "full"})
    if response.status_code == 404:
      return None
    part = _payloads(response.json().get("payload", {})).get(section)
    if part is None:
      return None
    body = part.get("body", {})
    if "data" in body:
      return _data(body["data"])
    if "attachmentId" not in body:
      return None
    return _data((await self._get(f"/messages/{message_id}/attachments/{body['attachmentId']}"))["data"])

  async def change_labels(self, message_ids: Sequence[str], *, add: AbstractSet[str] = frozenset(), remove: AbstractSet[str] = frozenset()) -> None:
    await self._request("POST", "/messages/batchModify", json={"ids": list(message_ids), "addLabelIds": sorted(add), "removeLabelIds": sorted(remove)})

  async def thread_ref(self, message_id: str) -> str | None:
    response = await self._request("GET", f"/messages/{message_id}", params={"format": "minimal"})
    return None if response.status_code == 404 else response.json()["threadId"]

  async def create_draft(self, raw: bytes, thread_ref: str | None) -> str:
    """Sent as an upload: in the plain call a message may not be larger than a few MB."""
    boundary = f"bessel-{uuid4().hex}"
    about = json.dumps({"message": {"threadId": thread_ref} if thread_ref else {}})
    head = f"--{boundary}\r\nContent-Type: application/json\r\n\r\n{about}\r\n--{boundary}\r\nContent-Type: message/rfc822\r\n\r\n"
    response = await self._request(
      "POST",
      "/drafts",
      base=UPLOAD_URL,
      params={"uploadType": "multipart"},
      content=head.encode() + raw + f"\r\n--{boundary}--\r\n".encode(),
      content_type=f"multipart/related; boundary={boundary}",
    )
    if response.status_code == 404:
      raise MailRefusedError("The conversation is no longer in Gmail")
    return response.json()["id"]

  async def send_draft(self, draft_id: str) -> bool:
    """A draft can be sent once: False when it is no longer there."""
    return (await self._request("POST", "/drafts/send", json={"id": draft_id})).status_code != 404

  async def delete_draft(self, draft_id: str) -> bool:
    return (await self._request("DELETE", f"/drafts/{draft_id}")).status_code != 404

  async def was_sent(self, message_id: str) -> bool:
    found, _ = await self.list_ids(f"in:sent rfc822msgid:{message_id.strip('<>')}", limit=1)
    return bool(found)


def _first(errors: BaseExceptionGroup[MailProviderError]) -> MailProviderError:
  flat: list[MailProviderError] = []
  for error in errors.exceptions:
    flat += [_first(error)] if isinstance(error, BaseExceptionGroup) else [error]
  return next((e for kind in (MailAuthError, MailSetupError, MailBusyError) for e in flat if isinstance(e, kind)), flat[0])


def _error(response: httpx.Response) -> MailProviderError:
  text = response.text
  if response.status_code == 429 or "ateLimitExceeded" in text or "RATE_LIMIT_EXCEEDED" in text or "quotaExceeded" in text:
    return MailBusyError("Gmail wants fewer requests for a moment")
  if "accessNotConfigured" in text or "SERVICE_DISABLED" in text:
    return MailSetupError("The Gmail API isn't turned on in Bessel's Google Cloud project yet")
  if response.status_code == 401 or "insufficientPermissions" in text or "ACCESS_TOKEN_SCOPE_INSUFFICIENT" in text:
    return MailAuthError("Google no longer lets Bessel read this mailbox")
  if response.status_code == 400:
    try:
      told = str(response.json()["error"]["message"])[:200]
    except (ValueError, KeyError, TypeError):
      told = "it couldn't be read"
    return MailRefusedError(f"Gmail refused: {told}")
  return MailProviderError(f"Gmail answered {response.status_code}")
