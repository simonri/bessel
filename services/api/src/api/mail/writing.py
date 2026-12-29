"""Turns what the user wrote into a message. The headers are written here: Python's own folding garbles long names, and
long references, which is what other mail apps keep a conversation together by."""

import html
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from email import policy
from email.header import Header
from email.message import EmailMessage
from email.utils import format_datetime, quote

import nh3

from api.mail.html import safe_html
from api.mail.messages import Address
from api.mail.provider import Content

_BODY = policy.SMTP.clone(cte_type="7bit")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]+")
_TOKEN = re.compile(r"[a-z0-9][a-z0-9!#$&^_.+-]{0,60}")
_MESSAGE_ID = re.compile(r"<[!-;=?-~]+>")
# The first says which conversation it is, the last ones where in it.
MAX_REFERENCES = 20


@dataclass(frozen=True)
class File:
  name: str
  content_type: str
  data: bytes


@dataclass(frozen=True)
class Original:
  """The mail that is answered or passed on."""

  message_id: str | None
  references: list[str]
  sender: Address | None
  received_at: datetime
  content: Content
  subject: str = ""
  to: Sequence[Address] = ()
  cc: Sequence[Address] = ()
  # The pictures in its text, by the id the text has for them.
  pictures: Mapping[str, File] = field(default_factory=dict)


@dataclass(frozen=True)
class Letter:
  # None lets Gmail fill in the user's name and address.
  sender: Address | None
  to: Sequence[Address]
  subject: str
  text: str
  message_id: str
  written_at: datetime
  cc: Sequence[Address] = field(default_factory=list)
  bcc: Sequence[Address] = field(default_factory=list)
  answers: Original | None = None
  forwards: Original | None = None
  files: Sequence[File] = ()


def _words(name: str, value: str) -> str:
  value = _CONTROL.sub(" ", value).strip()
  return Header(value, "us-ascii" if value.isascii() else "utf-8", header_name=name).encode(linesep="\r\n")


def _person(person: Address) -> str:
  name = _CONTROL.sub(" ", person.name or "").strip()
  if not name:
    return person.address
  shown = f'"{quote(name)}"' if name.isascii() else Header(name, "utf-8").encode(linesep="\r\n")
  return f"{shown} <{person.address}>"


def _people(people: Sequence[Address]) -> str:
  return ",\r\n ".join(map(_person, people))


def _references(original: Original) -> list[str]:
  ids = [i for i in [*original.references, *([original.message_id] if original.message_id else [])] if _MESSAGE_ID.fullmatch(i) and len(i) < 900]
  ids = list(dict.fromkeys(ids))
  return ids if len(ids) <= MAX_REFERENCES else [ids[0], *ids[1 - MAX_REFERENCES :]]


def _quotable(original: Content, pictures: Mapping[str, str]) -> str:
  """The sender's page without what would change the answer around it, or point to pictures that don't come along."""
  if original.html is None:
    return html.escape(original.text).replace("\n", "<br>\n")
  body = re.sub(r"<style\b.*?</style\s*>", "", safe_html(original.html), flags=re.IGNORECASE | re.DOTALL)
  for picture, own in pictures.items():
    body = body.replace(f'"cid:{html.escape(picture)}"', f'"cid:{own}"')
  return nh3.clean(
    re.sub(r"""<img[^>]+src=["']cid:(?!picture\d+@bessel["'])[^>]*>""", "", body, flags=re.IGNORECASE),
    tags=nh3.ALLOWED_TAGS | {"font", "center"},
    attributes={
      "*": {"style", "align", "valign", "width", "height", "bgcolor", "dir"},
      "a": {"href"},
      "img": {"src", "alt"},
      "table": {"cellpadding", "cellspacing", "border"},
      "td": {"colspan", "rowspan"},
      "th": {"colspan", "rowspan"},
      "font": {"color", "face", "size"},
    },
    url_schemes={"http", "https", "mailto", "tel", "cid"},
  )


def _named(person: Address | None) -> str:
  if person is None:
    return "someone"
  return f"{person.name} <{person.address}>" if person.name else person.address


def _passed_on(original: Original, pictures: Mapping[str, str]) -> tuple[str, str]:
  about = [
    ("From", _named(original.sender)),
    ("Date", f"{original.received_at:%-d %B %Y at %H:%M}"),
    ("Subject", original.subject),
    ("To", ", ".join(map(_named, original.to))),
    ("Cc", ", ".join(map(_named, original.cc))),
  ]
  start = "---------- Forwarded message ---------"
  lines = [start, *(f"{name}: {value}" for name, value in about if value)]
  page = "<br>\n".join(map(html.escape, lines))
  return "\n".join([*lines, "", original.content.text]), f'<br><div class="gmail_quote"><div>{page}</div><br>\n{_quotable(original.content, pictures)}</div>'


def _bodies(letter: Letter, pictures: Mapping[str, str]) -> tuple[str, str]:
  text = letter.text.replace("\r\n", "\n").rstrip()
  page = f"<div>{html.escape(text).replace(chr(10), '<br>' + chr(10))}</div>"
  if letter.forwards is not None:
    below, shown = _passed_on(letter.forwards, pictures)
    return f"{text}\n\n{below}\n", page + shown
  if (original := letter.answers) is None:
    return f"{text}\n", page
  said = f"On {original.received_at:%-d %B %Y at %H:%M}, {_named(original.sender)} wrote:"
  quoted = "\n".join(f"> {line}".rstrip() for line in original.content.text.splitlines())
  style = "margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex"
  page += (
    f'<br><div class="gmail_quote"><div>{html.escape(said)}</div>'
    + f'<blockquote type="cite" class="gmail_quote" style="{style}">{_quotable(original.content, {})}</blockquote></div>'
  )
  return f"{text}\n\n{said}\n{quoted}\n", page


def _described(file: File) -> dict[str, str]:
  name = _CONTROL.sub(" ", file.name).strip()
  main, _, sub = file.content_type.lower().partition("/")
  # What isn't a plain type, or is made of messages in turn, is a file like any other.
  if not (_TOKEN.fullmatch(main) and _TOKEN.fullmatch(sub)) or main in ("message", "multipart"):
    main, sub = "application", "octet-stream"
  return {"maintype": main, "subtype": sub, "filename": name or "File"}


def write(letter: Letter, *, show_bcc: bool) -> bytes:
  """`show_bcc`: Gmail reads the hidden recipients from the message and takes them out; anywhere else they would show."""
  headers = [
    *([("From", _person(letter.sender))] if letter.sender else []),
    *([("To", _people(letter.to))] if letter.to else []),
    *([("Cc", _people(letter.cc))] if letter.cc else []),
    *([("Bcc", _people(letter.bcc))] if letter.bcc and show_bcc else []),
    ("Subject", _words("Subject", letter.subject)),
    ("Date", format_datetime(letter.written_at)),
    ("Message-ID", letter.message_id),
  ]
  if letter.answers is not None and (references := _references(letter.answers)):
    headers += [("References", "\r\n ".join(references))]
    if letter.answers.message_id in references:
      headers += [("In-Reply-To", letter.answers.message_id)]
  pictures = letter.forwards.pictures if letter.forwards is not None else {}
  ids = {theirs: f"picture{number}@bessel" for number, theirs in enumerate(pictures)}
  text, page = _bodies(letter, ids)
  body = EmailMessage(policy=_BODY)
  body.set_content(text)
  body.add_alternative(page, subtype="html")
  shown = body.get_payload()[1]
  for theirs, own in ids.items():
    shown.add_related(pictures[theirs].data, cid=f"<{own}>", disposition="inline", **_described(pictures[theirs]))
  for file in letter.files:
    body.add_attachment(file.data, **_described(file))
  return "".join(f"{name}: {value}\r\n" for name, value in headers).encode("ascii") + body.as_bytes()
