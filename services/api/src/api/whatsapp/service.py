from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime, timedelta
from uuid import UUID

from api.common.encryption import decrypt, encrypt
from api.common.utils import generate_uuid, utc_now
from api.ingest_tokens.repository import IngestTokenRepository
from api.models.whatsapp_message import WhatsAppMessage
from api.postgres import AsyncSession
from api.whatsapp.repository import WhatsAppRepository
from api.whatsapp.schemas import IncomingMessage, IncomingReaction, WhatsAppChat, WhatsAppHit, WhatsAppReaction, WhatsAppStatus, WhatsAppText

# What the reader's token is called, alone or as "whatsapp@<computer>". Its last sign of life is known by it.
READER = "whatsapp"

SEARCHED_AT_A_TIME = 1000


class WhatsAppService:
  async def receive(self, session: AsyncSession, user_id: UUID, messages: list[IncomingMessage], reactions: list[IncomingReaction]) -> None:
    repository = WhatsAppRepository.from_session(session)
    latest = {(m.chat_id, m.message_id): m for m in messages}
    if deleted := [key for key, m in latest.items() if m.text is None]:
      await repository.remove(user_id, deleted)
    now = utc_now()
    if rows := [
      {
        "id": generate_uuid(),
        "created_at": now,
        "user_id": user_id,
        **m.model_dump(exclude={"text"}),
        "encrypted_text": encrypt(m.text),
      }
      for m in latest.values()
      if m.text is not None
    ]:
      await repository.save(rows)
    await self._react(repository, user_id, reactions)

  async def _react(self, repository: WhatsAppRepository, user_id: UUID, reactions: list[IncomingReaction]) -> None:
    latest = {(r.chat_id, r.message_id, r.sender_id): r for r in sorted(reactions, key=lambda r: r.reacted_at)}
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
    page = [
      WhatsAppText(at=row.sent_at, sender=row.sender, text=decrypt(row.encrypted_text), reactions=reactions[row.chat_id, row.message_id])
      for row in rows[:limit]
    ]
    return page[::-1], len(rows) > limit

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
    hits = [
      WhatsAppHit(
        chat_id=row.chat_id,
        chat=row.chat_name,
        at=row.sent_at,
        sender=row.sender,
        text=text,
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
    by_message[row.chat_id, row.message_id].append(WhatsAppReaction(sender=row.sender, emoji=decrypt(row.encrypted_emoji), at=row.reacted_at))
  return by_message


def _days_ago(days: int | None) -> datetime | None:
  return None if days is None else utc_now() - timedelta(days=days)


whatsapp_service = WhatsAppService()
