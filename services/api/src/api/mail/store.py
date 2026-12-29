"""How a message's text is kept: compressed, then encrypted."""

import json
import zlib
from datetime import datetime, timedelta

from api.common.encryption import InvalidToken, decrypt_bytes, encrypt_bytes
from api.common.utils import utc_now
from api.mail.provider import Content

# How far back mail is copied, and its text kept.
KEEP = timedelta(days=365)


def keep_since(now: datetime | None = None) -> datetime:
  return (now or utc_now()) - KEEP


def pack(content: Content) -> bytes:
  return encrypt_bytes(zlib.compress(json.dumps({"text": content.text, "html": content.html}).encode("utf-8", "surrogatepass")))


def unpack(encrypted: bytes) -> Content | None:
  """None when it can't be read, as after a change of key: then the provider is asked."""
  try:
    data = json.loads(zlib.decompress(decrypt_bytes(encrypted)).decode("utf-8", "surrogatepass"))
  except (InvalidToken, zlib.error, ValueError):
    return None
  return Content(text=data["text"], html=data["html"])
