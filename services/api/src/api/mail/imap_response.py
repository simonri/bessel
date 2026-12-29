"""Reads IMAP FETCH answers, which are nested lists with strings that can come as counted bytes in between."""

import re
from collections.abc import Iterator, Sequence
from typing import Any

from api.mail.content import MAX_DEPTH, Part
from api.mail.messages import header_text
from api.mail.provider import MailProviderError

type Node = bytes | None | list[Node]

_TOKEN = re.compile(rb'\s*(?:(\()|(\))|"((?:[^"\\]|\\.)*)"|(BODY\[[^\]]*\](?:<\d+>)?)|([^\s()"]+))')
_LITERAL_END = re.compile(rb"\{\d+\}$")
_OPEN, _CLOSE = object(), object()


def _tokens(data: Sequence[Any]) -> Iterator[Any]:
  """imaplib hands over a literal as (what came before it, its bytes), and everything else as plain bytes."""
  for item in data:
    if item is None:
      continue
    line, literal = item if isinstance(item, tuple) else (item, None)
    if literal is not None:
      line = _LITERAL_END.sub(b"", line)
    position = 0
    line = line.rstrip()
    while position < len(line):
      match = _TOKEN.match(line, position)
      if match is None:
        raise MailProviderError("The mail server sent something that can't be read")
      position = match.end()
      if match[1]:
        yield _OPEN
      elif match[2]:
        yield _CLOSE
      elif match[3] is not None:
        yield re.sub(rb"\\(.)", rb"\1", match[3])
      elif match[4]:
        yield match[4]
      else:
        yield None if match[5].upper() == b"NIL" else match[5]
    if literal is not None:
      yield literal


def fetched(data: Sequence[Any]) -> list[dict[str, Node]]:
  """One dict per message, by the item's name: {"UID": b"5", "FLAGS": [...], "BODYSTRUCTURE": [...], "BODY[1]": b"..."}."""
  stack: list[list[Any]] = [[]]
  for token in _tokens(data):
    if token is _OPEN:
      stack.append([])
    elif token is _CLOSE:
      if len(stack) == 1:
        raise MailProviderError("The mail server sent something that can't be read")
      done = stack.pop()
      stack[-1].append(done)
    else:
      stack[-1].append(token)
  if len(stack) != 1:
    raise MailProviderError("The mail server's answer was cut off")
  return [_named(item) for item in stack[0] if isinstance(item, list)]


def _named(item: list[Any]) -> dict[str, Node]:
  return {key.decode("ascii", "replace").upper(): value for key, value in zip(item[::2], item[1::2], strict=False) if isinstance(key, bytes)}


def number(value: Node) -> int:
  return int(value) if isinstance(value, bytes) and value.isdigit() else 0


def _text(value: Node) -> str | None:
  return value.decode("utf-8", "replace") if isinstance(value, bytes) else None


def _params(value: Node) -> dict[str, str]:
  if not isinstance(value, list):
    return {}
  return {(_text(k) or "").lower(): _text(v) or "" for k, v in zip(value[::2], value[1::2], strict=False)}


def _disposition(fields: Sequence[Node]) -> tuple[str, dict[str, str]]:
  """The first (name (params)) among the fields after the fixed ones."""
  for value in fields:
    if isinstance(value, list) and len(value) == 2 and isinstance(value[0], bytes) and value[0].lower() in (b"inline", b"attachment"):
      return value[0].decode().lower(), _params(value[1])
  return "", {}


def _name(*sources: dict[str, str]) -> str | None:
  for source in sources:
    for key in ("filename*", "filename", "name*", "name"):
      if source.get(key):
        return header_text(source[key], extended=key.endswith("*"))
  return None


def structure(node: Node, section: str = "", depth: int = 0) -> Part:
  """A BODYSTRUCTURE as a tree, with the section numbers to fetch each part by."""
  if not isinstance(node, list) or not node or depth > MAX_DEPTH:
    return Part(section or "1", "application/octet-stream")
  if isinstance(node[0], list):
    count = next((i for i, child in enumerate(node) if not isinstance(child, list)), len(node))
    subtype = (_text(node[count]) if count < len(node) else None) or "mixed"
    children = [structure(child, f"{section}.{i}" if section else str(i), depth + 1) for i, child in enumerate(node[:count], start=1)]
    return Part(section, f"multipart/{subtype.lower()}", children=children)
  fields = [*node, *[None] * (7 - len(node))]
  params = _params(fields[2])
  kind, disposition = _disposition(fields[7:])
  return Part(
    section=section or "1",
    content_type=f"{(_text(fields[0]) or 'application').lower()}/{(_text(fields[1]) or 'octet-stream').lower()}",
    size=number(fields[6]),
    charset=params.get("charset"),
    encoding=(_text(fields[5]) or "").lower() or None,
    name=_name(disposition, params),
    content_id=(_text(fields[3]) or "").strip().strip("<>") or None,
    attached=kind == "attachment",
  )
