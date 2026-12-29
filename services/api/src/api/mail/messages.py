"""Reading mail into plain structures, and building drafts. No network here."""

import base64
import re
import unicodedata
from collections.abc import Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass, field
from datetime import UTC, datetime
from email import policy
from email.header import decode_header, make_header
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import format_datetime, formataddr, getaddresses, make_msgid, parsedate_to_datetime
from urllib.parse import unquote_to_bytes

from bs4 import BeautifulSoup, CData, NavigableString, PageElement, Tag

from api.common.pdf import open_pdf
from api.exceptions import ResourceNotFound, ValidationError

MAX_TEXT_CHARS = 20_000
MAX_QUOTED_LINES = 40
MAX_PDF_PAGES = 200
# Mail that no person wrote: lists, notifications, receipts.
_NO_REPLY = re.compile(r"^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?)\b", re.IGNORECASE)
# Where a reply's own text ends and the quoted conversation begins.
_QUOTE_HEADER = re.compile(r"^(On .+ wrote:|Den .+ skrev.*:|-----\s*Original Message\s*-----|From: .+)$")

HEADER_FIELDS = (
  "FROM",
  "TO",
  "CC",
  "REPLY-TO",
  "SUBJECT",
  "DATE",
  "MESSAGE-ID",
  "IN-REPLY-TO",
  "REFERENCES",
  "LIST-UNSUBSCRIBE",
  "LIST-ID",
  "AUTO-SUBMITTED",
  "PRECEDENCE",
)

_parser = BytesParser(policy=policy.default)


@dataclass(frozen=True)
class Address:
  name: str | None
  address: str


@dataclass(frozen=True)
class Attachment:
  name: str | None
  content_type: str
  size: int


@dataclass(frozen=True)
class Envelope:
  """What the headers say about one message."""

  folder: str
  uid: int
  subject: str
  sender: Address | None
  to: list[Address]
  cc: list[Address]
  reply_to: list[Address]
  date: datetime | None
  message_id: str | None
  in_reply_to: str | None
  references: list[str]
  automated: bool
  unread: bool
  flagged: bool


@dataclass(frozen=True)
class Message:
  envelope: Envelope
  text: str
  truncated: bool
  attachments: list[Attachment] = field(default_factory=list)


def _addresses(value: str | None) -> list[Address]:
  return [Address(name or None, address.lower()) for name, address in getaddresses([value or ""]) if address]


def _ids(value: str | None) -> list[str]:
  return re.findall(r"<[^<>\s]+>", value or "")


def _date(value: str | None) -> datetime | None:
  if not value:
    return None
  try:
    parsed = parsedate_to_datetime(value)
  except (TypeError, ValueError):
    return None
  return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


_CONTROL = re.compile(r"[\x00-\x1f\x7f]+")


def _header(headers: EmailMessage, name: str) -> str | None:
  """A header as text on one line. Raw 8-bit bytes are read as UTF-8 when they are, else as Latin-1, as mail apps do.
  A sender can encode CR/LF into a name or subject, which the parser refuses with ValueError: one such message then
  broke every search that listed it, and raw it would reach the model as is."""
  raw = next((v for k, v in headers.raw_items() if k.lower() == name.lower()), None)
  if raw is None:
    return None
  try:
    data = raw.encode("ascii", "surrogateescape")
    try:
      data.decode()
      text = str(headers.get(name))
    except UnicodeDecodeError:
      text = str(policy.default.header_fetch_parse(name, data.decode("latin-1")))
  except ValueError:
    text = str(make_header(decode_header(raw)))
  return _CONTROL.sub(" ", text)


def header_text(value: str, *, extended: bool = False) -> str:
  """A name out of a header's parameter: RFC 2231's charset''percent-encoded, or an encoded word."""
  if extended and value.count("'") >= 2:
    charset, _, rest = value.split("'", 2)
    try:
      value = unquote_to_bytes(rest).decode(charset or "utf-8", "replace")
    except LookupError:
      value = unquote_to_bytes(rest).decode("utf-8", "replace")
  elif "=?" in value:
    try:
      value = str(make_header(decode_header(value)))
    except (ValueError, LookupError):
      pass
  return _CONTROL.sub(" ", value).strip()


def envelope(folder: str, uid: int, flags: frozenset[str], raw_headers: bytes) -> Envelope:
  headers = _parser.parsebytes(raw_headers, headersonly=True)
  sender = next(iter(_addresses(_header(headers, "From"))), None)
  auto_submitted = (_header(headers, "Auto-Submitted") or "no").strip().lower()
  precedence = (_header(headers, "Precedence") or "").strip().lower()
  automated = (
    _header(headers, "List-Unsubscribe") is not None
    or _header(headers, "List-Id") is not None
    or auto_submitted != "no"
    or precedence in {"bulk", "list", "junk"}
    or (sender is not None and _NO_REPLY.match(sender.address) is not None)
  )
  return Envelope(
    folder=folder,
    uid=uid,
    subject=str(_header(headers, "Subject") or "").strip(),
    sender=sender,
    to=_addresses(_header(headers, "To")),
    cc=_addresses(_header(headers, "Cc")),
    reply_to=_addresses(_header(headers, "Reply-To")),
    date=_date(_header(headers, "Date")),
    message_id=next(iter(_ids(_header(headers, "Message-ID"))), None),
    in_reply_to=next(iter(_ids(_header(headers, "In-Reply-To"))), None),
    references=_ids(_header(headers, "References")),
    automated=automated,
    unread="\\Seen" not in flags,
    flagged="\\Flagged" in flags,
  )


# Inline styles that keep text from the reader's eyes while it stays in the markup.
_HIDDEN_STYLE = re.compile(r"display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d]*[1-9])", re.IGNORECASE)


_FONT_SIZE = re.compile(r"(?<![\w-])font-size\s*:\s*([\d.]*)", re.IGNORECASE)


def _too_small(text: PageElement) -> bool:
  """Whether the nearest size set around the text is 0. Newsletters set 0 on the outside and a real one further in."""
  for around in text.parents:
    if sizes := _FONT_SIZE.findall(str(around.get("style") or "")):
      return sizes[-1].strip("0.") == "" and sizes[-1] != ""
  return False


# Where a line or a paragraph ends, however many tags end there. Characters no letter has.
_LINE, _PARAGRAPH = "\ue000", "\ue001"
_MARKS = re.compile(f"[{_LINE}{_PARAGRAPH}]")
_BREAK = re.compile(rf"[ \t\n]*[{_LINE}{_PARAGRAPH}][{_LINE}{_PARAGRAPH} \t\n]*")
_PARAGRAPH_TAGS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "blockquote", "pre", "hr"}
_LINE_TAGS = {"div", "li", "tr", "table", "section", "article", "header", "footer", "main", "address", "center", "dt", "dd", "form", "title"}


def _line_break(found: re.Match[str]) -> str:
  return "\n\n" if _PARAGRAPH in found[0] or "\n" in found[0] else "\n"


def _keeps_lines(tag: Tag) -> bool:
  return tag.name == "pre" or re.search(r"white-space\s*:\s*(pre|break-spaces)", str(tag.get("style") or ""), re.IGNORECASE) is not None


def html_text(html: str) -> str:
  soup = BeautifulSoup(html, "html.parser")
  for hidden in soup(["script", "style", "head", "template"]):
    hidden.decompose()
  for element in soup.find_all(lambda tag: tag.has_attr("hidden") or _HIDDEN_STYLE.search(str(tag.get("style") or ""))):
    element.decompose()
  for text in [t for t in soup.find_all(string=True) if t.strip() and _too_small(t)]:
    text.extract()
  pieces: list[str] = []
  # Left to do, last first: what comes next, and whether its line breaks are meant.
  left: list[tuple[PageElement | str, bool]] = [(soup, False)]
  while left:
    piece, kept = left.pop()
    if isinstance(piece, Tag):
      kept = kept or _keeps_lines(piece)
      mark = _PARAGRAPH if piece.name in _PARAGRAPH_TAGS else _LINE if piece.name in _LINE_TAGS else ""
      pieces.append("\n" if piece.name == "br" else mark)
      left += [(mark or (" " if piece.name in ("td", "th") else ""), True), *((child, kept) for child in reversed(piece.contents))]
    elif type(piece) in (NavigableString, CData):
      words = _MARKS.sub("", piece)
      pieces.append(words if kept else re.sub(r"[ \t\r\n\f]+", " ", words))
    elif type(piece) is str:
      pieces.append(piece)
  lines = _BREAK.sub(_line_break, "".join(pieces))
  return re.sub(r"\n{3,}", "\n\n", re.sub(r"[ \t]*\n[ \t]*", "\n", lines)).strip()


def _part_text(part: EmailMessage) -> str:
  try:
    return part.get_content()
  except LookupError:
    # A charset Python doesn't know ("unknown-8bit"): UTF-8 if it reads as such, else Latin-1, which always does.
    payload = part.get_payload(decode=True) or b""
    try:
      return payload.decode()
    except UnicodeDecodeError:
      return payload.decode("latin-1")


def _size(part: EmailMessage) -> int:
  if part.is_multipart():
    # A forwarded message (message/rfc822) or a nested multipart: its parts, as they'd be saved.
    return len(b"".join(inner.as_bytes() for inner in part.get_payload()))
  return len(part.get_payload(decode=True) or b"")


def message(folder: str, uid: int, flags: frozenset[str], raw: bytes) -> Message:
  """The text the user sees. Mail apps show the HTML part where there is one, so that comes first, without what its
  styles hide: a sender could otherwise put instructions only in the plain part, or in hidden markup, that only an
  assistant reads."""
  parsed = _parser.parsebytes(raw)
  html = parsed.get_body(preferencelist=("html",))
  text = html_text(_part_text(html)) if html is not None else ""
  if not text:
    plain = parsed.get_body(preferencelist=("plain",))
    text = _part_text(plain).strip() if plain is not None else ""
  attachments = [Attachment(part.get_filename(), part.get_content_type(), _size(part)) for part in parsed.iter_attachments()]
  return Message(
    envelope=envelope(folder, uid, flags, raw),
    text=text[:MAX_TEXT_CHARS],
    truncated=len(text) > MAX_TEXT_CHARS,
    attachments=attachments,
  )


def _pdf_text(content: bytes) -> str:
  with open_pdf(content) as pdf:
    texts = [pdf[index].get_textpage().get_text_range().replace("\r\n", "\n").strip() for index in range(min(len(pdf), MAX_PDF_PAGES))]
  return "\n\n".join(f"[Page {number}]\n{text}" for number, text in enumerate(texts, start=1) if text)


def attachment_text(raw: bytes, number: int) -> tuple[Attachment, str]:
  """One attachment's text, counted from 1 as `message` lists them. A scanned PDF has none."""
  parts = list(_parser.parsebytes(raw).iter_attachments())
  if not 1 <= number <= len(parts):
    raise ResourceNotFound(f"No attachment {number}: this message has {len(parts)}")
  part = parts[number - 1]
  found = Attachment(part.get_filename(), part.get_content_type(), _size(part))
  if found.content_type == "message/rfc822":
    return found, message("", 0, frozenset(), part.get_payload(0).as_bytes()).text
  content = b"" if part.is_multipart() else part.get_payload(decode=True) or b""
  # Many senders call a PDF application/octet-stream, so its first bytes decide.
  if b"%PDF-" in content[:1024]:
    return found, _pdf_text(content)
  if part.get_content_maintype() == "text":
    text = _part_text(part)
    return found, html_text(text) if part.get_content_subtype() == "html" else text.strip()
  raise ValidationError(f"Only PDFs, text and forwarded mail can be read, and this is {found.content_type}")


def without_quotes(text: str) -> str:
  """A reply's own words: the quoted conversation under it is in the earlier messages already."""
  own: list[str] = []
  for line in text.splitlines():
    if _QUOTE_HEADER.match(line.strip()):
      break
    if not line.lstrip().startswith(">"):
      own.append(line)
  return "\n".join(own).strip()


def forward_subject(subject: str) -> str:
  return subject if re.match(r"^\s*(fwd?|vb|vs)\s*:", subject, re.IGNORECASE) else f"Fwd: {subject}".strip()


def reply_subject(subject: str) -> str:
  return subject if re.match(r"^\s*(re|sv|aw)\s*:", subject, re.IGNORECASE) else f"Re: {subject}".strip()


def _format(addresses: Sequence[Address]) -> str:
  # formataddr quotes the name: a sender named 'Bob", evil@x.com, "' must not become a recipient of the reply.
  return ", ".join(formataddr((a.name, a.address)) for a in addresses)


def draft(sender: str, to: Sequence[str], subject: str, body: str, *, cc: Sequence[str] = (), now: datetime) -> EmailMessage:
  mail = EmailMessage()
  mail["From"] = sender
  mail["To"] = ", ".join(to)
  if cc:
    mail["Cc"] = ", ".join(cc)
  mail["Subject"] = subject
  mail["Date"] = format_datetime(now)
  mail["Message-ID"] = make_msgid(domain=sender.rsplit("@", 1)[-1])
  mail.set_content(body)
  return mail


def answer_recipients(
  sender: Address | None, to: Sequence[Address], cc: Sequence[Address], reply_to: Sequence[Address], own: AbstractSet[str]
) -> tuple[list[Address], list[Address]]:
  """Who an answer goes to, and who else gets a copy when everyone is answered."""
  if sender is not None and sender.address in own:
    # Following up on one's own mail, as mail apps do: to whom it went, not back to oneself.
    answered = [a for a in to if a.address not in own] or [sender]
  else:
    answered = list(reply_to) or ([sender] if sender else [])
  others: list[Address] = []
  seen = {a.address for a in answered} | own
  for address in [*to, *cc]:
    if address.address not in seen:
      others.append(address)
      seen.add(address.address)
  return answered, others


def reply_draft(sender: str, own_addresses: frozenset[str], original: Message, body: str, *, reply_all: bool, now: datetime) -> EmailMessage:
  """A reply in the original's thread, quoting it the way mail apps do."""
  head = original.envelope
  to, others = answer_recipients(head.sender, head.to, head.cc, head.reply_to, own_addresses)
  cc = others if reply_all else []
  quoted = "\n".join(f"> {line}" for line in original.text.splitlines()[:MAX_QUOTED_LINES])
  who = (head.sender.name or head.sender.address) if head.sender else "someone"
  when = format_datetime(head.date) if head.date else "earlier"
  mail = draft(
    sender,
    [_format(to)] if to else [],
    reply_subject(head.subject),
    f"{body.rstrip()}\n\nOn {when}, {who} wrote:\n{quoted}\n",
    cc=[_format(cc)] if cc else [],
    now=now,
  )
  if head.message_id:
    mail["In-Reply-To"] = head.message_id
    mail["References"] = " ".join([*head.references, head.message_id])
  return mail


def imap_utf7_decode(name: str) -> str:
  """IMAP folder names are modified UTF-7 (RFC 3501): "Fo&Awg-retag" is "Företag", composed the way it would be typed."""

  def decode(match: re.Match[str]) -> str:
    chunk = match.group(1)
    if not chunk:
      return "&"
    padded = chunk.replace(",", "/") + "=" * (-len(chunk) % 4)
    return base64.b64decode(padded).decode("utf-16-be")

  return unicodedata.normalize("NFC", re.sub(r"&([^-]*)-", decode, name))


def imap_utf7_encode(name: str) -> str:
  out: list[str] = []
  pending: list[str] = []

  def flush() -> None:
    if pending:
      encoded = base64.b64encode("".join(pending).encode("utf-16-be")).decode().rstrip("=").replace("/", ",")
      out.append(f"&{encoded}-")
      pending.clear()

  for char in name:
    if 0x20 <= ord(char) <= 0x7E:
      flush()
      out.append("&-" if char == "&" else char)
    else:
      pending.append(char)
  flush()
  return "".join(out)
