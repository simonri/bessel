"""Which parts of a message are its text and which are attachments. No network here."""

import html as html_escape
import re
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

from api.mail.messages import html_text
from api.mail.provider import Content, RemoteAttachment

# Longer than any letter; past this a message is read from the provider only as far as this.
MAX_PART_BYTES = 2_000_000
MAX_DEPTH = 30
SNIPPET_CHARS = 200
_INVISIBLE = re.compile(r"[\u200b-\u200f\u2060\u00ad\u034f\ufeff\u2007]+")


@dataclass(frozen=True)
class Part:
  """One node of a message's MIME tree."""

  section: str
  content_type: str
  size: int = 0
  charset: str | None = None
  encoding: str | None = None
  name: str | None = None
  content_id: str | None = None
  attached: bool = False
  children: list["Part"] = field(default_factory=list)

  @property
  def is_text(self) -> bool:
    return self.content_type in ("text/plain", "text/html") and not self.attached and not self.name


def text_parts(part: Part) -> list[Part]:
  """The parts to show, in order. Of alternatives the richest is shown; the parts of a mixed message are all shown, since
  Apple Mail splits a letter with a picture in the middle into several texts."""
  if not part.children:
    return [part] if part.is_text else []
  if part.content_type == "multipart/alternative":
    shown = [(child, text_parts(child)) for child in part.children]
    rich = [texts for _, texts in shown if any(t.content_type == "text/html" for t in texts)]
    plain = [texts for _, texts in shown if texts]
    return (rich or plain or [[]])[-1]
  return [text for child in part.children for text in text_parts(child)]


def _leaves(part: Part, inside_alternative: bool = False) -> Iterator[tuple[Part, bool]]:
  if not part.children:
    yield part, inside_alternative
  for child in part.children:
    yield from _leaves(child, part.content_type == "multipart/alternative")


def attachments(root: Part) -> list[RemoteAttachment]:
  """Everything that isn't the text or another version of it."""
  shown = {id(p) for p in text_parts(root)}
  return [
    RemoteAttachment(leaf.section, leaf.name, leaf.content_type, leaf.size, leaf.content_id, leaf.encoding)
    for leaf, alternative in _leaves(root)
    if id(leaf) not in shown and not (alternative and leaf.is_text) and not leaf.content_type.startswith("multipart/")
  ]


def compose(parts: list[Part], text_of: Callable[[Part], str]) -> Content:
  texts = [(part, text_of(part)) for part in parts]
  if not any(part.content_type == "text/html" for part, _ in texts):
    return Content(text="\n\n".join(text.strip() for _, text in texts if text.strip()))
  html = "\n".join(
    text if part.content_type == "text/html" else f'<div style="white-space:pre-wrap">{html_escape.escape(text)}</div>' for part, text in texts if text.strip()
  )
  return Content(text=html_text(html), html=html)


def snippet(content: Content) -> str:
  """The first words, for the list. Newsletters pad theirs with invisible characters."""
  return " ".join(_INVISIBLE.sub("", content.text[: SNIPPET_CHARS * 10]).split())[:SNIPPET_CHARS]


def decode(data: bytes, charset: str | None) -> str:
  """Declared charsets are often wrong, and UTF-8 is hard to mistake, so it goes first. ISO-2022 is all ASCII bytes and
  would pass as UTF-8, so there the declaration counts."""
  declared = (charset or "").strip().strip('"').lower()
  order = [declared, "utf-8"] if declared.startswith(("iso-2022", "utf-16", "utf-7", "hz")) else ["utf-8", declared]
  for name in order:
    try:
      return data.decode(name) if name else data.decode()
    except (LookupError, UnicodeDecodeError):
      continue
  return data.decode("cp1252", "replace")
