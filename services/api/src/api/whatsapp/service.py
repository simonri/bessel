import re
from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import NamedTuple
from uuid import UUID

from api.common.encryption import decrypt, encrypt
from api.common.utils import generate_uuid, utc_now
from api.ingest_tokens.repository import IngestTokenRepository
from api.models.whatsapp_message import WhatsAppMessage
from api.postgres import AsyncSession
from api.whatsapp.repository import WhatsAppRepository
from api.whatsapp.schemas import IncomingMessage, IncomingReaction, WhatsAppChat, WhatsAppHit, WhatsAppReaction, WhatsAppReply, WhatsAppStatus, WhatsAppText

# What the reader's token is called, alone or as "whatsapp@<computer>". Its last sign of life is known by it.
READER = "whatsapp"

SEARCHED_AT_A_TIME = 1000

# How much of the message that is answered is shown with the answer.
QUOTED = 200

BARE_VOICE = re.compile(r"\[voice message[^\]]*\]")


# What the reader writes about a call that was answered, e.g. "[video call, 1 h 5 min]" (services/whatsapp/calls.go).
CALL_LENGTH = re.compile(r"\[(?:group )?(?:voice|video) call, (?:(?P<hours>\d+) h ?)?(?:(?P<minutes>\d+) min)?(?:(?P<seconds>\d+) s)?\]")

# A call that began before a window can reach into it.
LONGEST_CALL = timedelta(hours=12)


class Call(NamedTuple):
  start: datetime
  end: datetime


class WhatsAppService:
  async def receive(self, session: AsyncSession, user_id: UUID, messages: list[IncomingMessage], reactions: list[IncomingReaction]) -> None:
    repository = WhatsAppRepository.from_session(session)
    latest = {(m.chat_id, m.message_id): m for m in messages}
    if deleted := [key for key, m in latest.items() if m.text is None]:
      await repository.remove(user_id, deleted)
    written_out = await _written_out(repository, user_id, latest)
    now = utc_now()
    if rows := [
      {
        "id": generate_uuid(),
        "created_at": now,
        "user_id": user_id,
        **m.model_dump(exclude={"text", "reply_to"}),
        "encrypted_text": written_out.get(key) or encrypt(m.text),
        "reply_to_id": m.reply_to and m.reply_to.message_id,
        "reply_to_sender": m.reply_to and m.reply_to.sender,
        "encrypted_reply_text": encrypt(m.reply_to.text) if m.reply_to and m.reply_to.text else None,
      }
      for key, m in latest.items()
      if m.text is not None
    ]:
      await repository.save(rows)
    await self._react(repository, user_id, reactions)

  async def _react(self, repository: WhatsAppRepository, user_id: UUID, reactions: list[IncomingReaction]) -> None:
    latest = {(r.chat_id, r.message_id, r.sender_id, r.kind): r for r in sorted(reactions, key=lambda r: r.reacted_at)}
    for key, r in latest.items():
      if r.emoji is None:
        await repository.take_back(user_id, *key, r.reacted_at)
    now = utc_now()
    if rows := [
      {
        "id": generate_uuid(),
        "created_at": now,
        "user_id": user_id,
        **r.model_dump(exclude={"emoji"}),
        "encrypted_emoji": encrypt(r.emoji),
      }
      for r in latest.values()
      if r.emoji is not None
    ]:
      await repository.react(rows)

  async def status(self, session: AsyncSession, user_id: UUID) -> WhatsAppStatus:
    tokens = await IngestTokenRepository.from_session(session).list_active_for_user(user_id)
    return WhatsAppStatus(
      last_heard_at=max((t.last_used_at for t in tokens if t.last_used_at and t.name.split("@")[0] == READER), default=None),
      messages=await WhatsAppRepository.from_session(session).count(user_id),
    )

  async def chats(self, session: AsyncSession, user_id: UUID, *, name: str | None, arrived_days: int | None) -> list[WhatsAppChat]:
    rows = await WhatsAppRepository.from_session(session).chats(user_id, name=name, arrived_since=_days_ago(arrived_days))
    return [
      WhatsAppChat(chat_id=chat_id, name=name, is_group=is_group, messages=messages, first_at=first_at, last_at=last_at)
      for chat_id, name, is_group, messages, first_at, last_at in rows
    ]

  async def read(
    self,
    session: AsyncSession,
    user_id: UUID,
    chat_id: str,
    *,
    sent_from: datetime | None,
    sent_before: datetime | None,
    arrived_days: int | None,
    offset: int,
    limit: int,
  ) -> tuple[list[WhatsAppText], bool]:
    """The latest `limit` messages after skipping `offset`, oldest first, and whether there are earlier ones."""
    repository = WhatsAppRepository.from_session(session)
    rows = await repository.latest(
      user_id,
      chat_id=chat_id,
      sent_from=sent_from,
      sent_before=sent_before,
      arrived_since=_days_ago(arrived_days),
      offset=offset,
      limit=limit + 1,
    )
    reactions = await _reactions(repository, user_id, rows[:limit])
    replies = await _replies(repository, user_id, rows[:limit])
    page = [
      WhatsAppText(
        at=row.sent_at,
        sender=row.sender,
        text=decrypt(row.encrypted_text),
        reply_to=replies.get(row.id),
        reactions=reactions[row.chat_id, row.message_id],
      )
      for row in rows[:limit]
    ]
    return page[::-1], len(rows) > limit

  async def calls(self, session: AsyncSession, user_id: UUID, start: datetime, end: datetime) -> list[Call]:
    """The calls in the window whose length is known, in order."""
    rows = await WhatsAppRepository.from_session(session).calls(user_id, start - LONGEST_CALL, end)
    calls = [
      Call(row.sent_at, row.sent_at + timedelta(**{unit: int(amount) for unit, amount in length.groupdict(default="0").items()}))
      for row in rows
      if (length := CALL_LENGTH.fullmatch(decrypt(row.encrypted_text)))
    ]
    return [call for call in calls if call.end > start]

  async def search(
    self,
    session: AsyncSession,
    user_id: UUID,
    query: str,
    *,
    chat_id: str | None,
    sent_from: datetime | None,
    sent_before: datetime | None,
    limit: int,
  ) -> tuple[list[WhatsAppHit], bool]:
    """Messages with every word of `query`, the latest first, and whether there are more.

    The text is encrypted, so it is looked through here rather than in the database."""
    repository = WhatsAppRepository.from_session(session)
    words = query.casefold().split()
    found: list[tuple[WhatsAppMessage, str]] = []
    more = False
    offset = 0
    while not more and (
      rows := await repository.latest(user_id, chat_id=chat_id, sent_from=sent_from, sent_before=sent_before, offset=offset, limit=SEARCHED_AT_A_TIME)
    ):
      for row in rows:
        text = decrypt(row.encrypted_text)
        if all(word in text.casefold() for word in words):
          if more := len(found) == limit:
            break
          found.append((row, text))
      offset += len(rows)
    reactions = await _reactions(repository, user_id, [row for row, _ in found])
    replies = await _replies(repository, user_id, [row for row, _ in found])
    hits = [
      WhatsAppHit(
        chat_id=row.chat_id,
        chat=row.chat_name,
        at=row.sent_at,
        sender=row.sender,
        text=text,
        reply_to=replies.get(row.id),
        reactions=reactions[row.chat_id, row.message_id],
      )
      for row, text in found
    ]
    return hits, more


async def _reactions(
  repository: WhatsAppRepository, user_id: UUID, messages: Sequence[WhatsAppMessage]
) -> defaultdict[tuple[str, str], list[WhatsAppReaction]]:
  """By chat and message."""
  by_message: defaultdict[tuple[str, str], list[WhatsAppReaction]] = defaultdict(list)
  for row in await repository.reactions(user_id, messages):
    by_message[row.chat_id, row.message_id].append(
      WhatsAppReaction(
        sender=row.sender,
        emoji=decrypt(row.encrypted_emoji) if row.kind == "emoji" else None,
        vote=decrypt(row.encrypted_emoji) if row.kind == "vote" else None,
        at=row.reacted_at,
      )
    )
  return by_message


async def _replies(repository: WhatsAppRepository, user_id: UUID, messages: Sequence[WhatsAppMessage]) -> dict[UUID, WhatsAppReply]:
  """What each message answers: as it reads now, or as it was quoted when it isn't here."""
  answered = {(m.chat_id, m.reply_to_id) for m in messages if m.reply_to_id}
  originals = {(m.chat_id, m.message_id): m for m in await repository.by_key(user_id, answered)}
  replies = {}
  for m in messages:
    if not m.reply_to_id:
      continue
    original = originals.get((m.chat_id, m.reply_to_id))
    text = original.encrypted_text if original else m.encrypted_reply_text
    replies[m.id] = WhatsAppReply(
      sender=original.sender if original else m.reply_to_sender,
      text=_short(decrypt(text)) if text else None,
    )
  return replies


async def _written_out(repository: WhatsAppRepository, user_id: UUID, messages: dict[tuple[str, str], IncomingMessage]) -> dict[tuple[str, str], str]:
  """The encrypted text of voice messages that come again without their words, as when linking anew: they keep them."""
  bare = [key for key, m in messages.items() if m.text and BARE_VOICE.fullmatch(m.text)]
  return {(m.chat_id, m.message_id): m.encrypted_text for m in await repository.by_key(user_id, bare)}


def _short(text: str) -> str:
  text = " ".join(text.split())
  return text if len(text) <= QUOTED else f"{text[: QUOTED - 1]}…"


def _days_ago(days: int | None) -> datetime | None:
  return None if days is None else utc_now() - timedelta(days=days)


whatsapp_service = WhatsAppService()
