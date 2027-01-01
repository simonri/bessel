from collections.abc import Collection, Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, Row, delete, exists, func, or_, select, tuple_, update
from sqlalchemy.dialects.postgresql import aggregate_order_by, insert

from api.common.repository.base import RepositoryBase
from api.models.whatsapp_message import WhatsAppMessage, WhatsAppReaction

# What the reader calls a call, among the messages.
CALL_ID_PREFIX = "call-"


def _arrived(since: datetime) -> ColumnElement[bool]:
  """A message that came in, or got a reaction, since then."""
  reacted = exists().where(
    WhatsAppReaction.user_id == WhatsAppMessage.user_id,
    WhatsAppReaction.chat_id == WhatsAppMessage.chat_id,
    WhatsAppReaction.message_id == WhatsAppMessage.message_id,
    WhatsAppReaction.created_at >= since,
  )
  return or_(WhatsAppMessage.created_at >= since, reacted)


class WhatsAppRepository(RepositoryBase[WhatsAppMessage]):
  model = WhatsAppMessage

  async def save(self, rows: list[dict[str, Any]]) -> None:
    """A message that is already there gets its new text and names, but keeps the day it came in and what it answers."""
    statement = insert(WhatsAppMessage).values(rows)
    changed: dict[str, Any] = {name: statement.excluded[name] for name in ("chat_name", "sender", "encrypted_text")}
    for name in ("reply_to_id", "reply_to_sender", "encrypted_reply_text"):
      changed[name] = func.coalesce(statement.excluded[name], getattr(WhatsAppMessage, name))
    await self.session.execute(statement.on_conflict_do_update(constraint="whatsapp_messages_user_id_chat_id_message_id_key", set_=changed))

  async def remove(self, user_id: UUID, keys: list[tuple[str, str]]) -> None:
    for model in (WhatsAppMessage, WhatsAppReaction):
      await self.session.execute(delete(model).where(model.user_id == user_id, tuple_(model.chat_id, model.message_id).in_(keys)))
    answers = tuple_(WhatsAppMessage.chat_id, WhatsAppMessage.reply_to_id).in_(keys)
    await self.session.execute(update(WhatsAppMessage).where(WhatsAppMessage.user_id == user_id, answers).values(encrypted_reply_text=None))

  async def remove_all(self, user_id: UUID) -> None:
    for model in (WhatsAppMessage, WhatsAppReaction):
      await self.session.execute(delete(model).where(model.user_id == user_id))

  async def by_key(self, user_id: UUID, keys: Collection[tuple[str, str]]) -> Sequence[WhatsAppMessage]:
    """By chat and message id."""
    if not keys:
      return []
    where = tuple_(WhatsAppMessage.chat_id, WhatsAppMessage.message_id).in_(keys)
    return await self.get_all(self.get_base_statement().where(WhatsAppMessage.user_id == user_id, where))

  async def react(self, rows: list[dict[str, Any]]) -> None:
    """One each: another emoji replaces the one before. An earlier one that arrives late changes nothing."""
    statement = insert(WhatsAppReaction).values(rows)
    changed = {name: statement.excluded[name] for name in ("created_at", "sender", "reacted_at", "encrypted_emoji")}
    await self.session.execute(
      statement.on_conflict_do_update(
        constraint="whatsapp_reactions_one_of_a_kind_key", set_=changed, where=WhatsAppReaction.reacted_at < statement.excluded.reacted_at
      )
    )

  async def take_back(self, user_id: UUID, chat_id: str, message_id: str, sender_id: str, kind: str, at: datetime) -> None:
    await self.session.execute(
      delete(WhatsAppReaction).where(
        WhatsAppReaction.user_id == user_id,
        WhatsAppReaction.chat_id == chat_id,
        WhatsAppReaction.message_id == message_id,
        WhatsAppReaction.sender_id == sender_id,
        WhatsAppReaction.kind == kind,
        WhatsAppReaction.reacted_at <= at,
      )
    )

  async def reactions(self, user_id: UUID, messages: Sequence[WhatsAppMessage]) -> Sequence[WhatsAppReaction]:
    """Those to `messages`, oldest first."""
    if not messages:
      return []
    about = tuple_(WhatsAppReaction.chat_id, WhatsAppReaction.message_id).in_([(m.chat_id, m.message_id) for m in messages])
    statement = select(WhatsAppReaction).where(WhatsAppReaction.user_id == user_id, about)
    return (await self.session.execute(statement.order_by(WhatsAppReaction.reacted_at, WhatsAppReaction.id))).scalars().all()

  async def count(self, user_id: UUID) -> int:
    return (await self.session.execute(select(func.count()).select_from(WhatsAppMessage).where(WhatsAppMessage.user_id == user_id))).scalar_one()

  async def chats(self, user_id: UUID, *, name: str | None, arrived_since: datetime | None) -> Sequence[Row[Any]]:
    """The chats, the most recently active first. Each goes by the name its latest message came with."""
    last = func.max(WhatsAppMessage.sent_at)
    current_name = func.array_agg(aggregate_order_by(WhatsAppMessage.chat_name, WhatsAppMessage.sent_at.desc()))[1]
    statement = (
      select(WhatsAppMessage.chat_id, current_name, WhatsAppMessage.is_group, func.count(), func.min(WhatsAppMessage.sent_at), last)
      .where(WhatsAppMessage.user_id == user_id)
      .group_by(WhatsAppMessage.chat_id, WhatsAppMessage.is_group)
      .order_by(last.desc(), WhatsAppMessage.chat_id)
    )
    if arrived_since is not None:
      statement = statement.where(_arrived(arrived_since))
    if name:
      statement = statement.having(current_name.icontains(name, autoescape=True))
    return (await self.session.execute(statement)).all()

  async def calls(self, user_id: UUID, started_from: datetime, started_before: datetime) -> Sequence[WhatsAppMessage]:
    return await self.get_all(
      self.get_base_statement()
      .where(WhatsAppMessage.user_id == user_id, WhatsAppMessage.message_id.startswith(CALL_ID_PREFIX, autoescape=True))
      .where(WhatsAppMessage.sent_at >= started_from, WhatsAppMessage.sent_at < started_before)
      .order_by(WhatsAppMessage.sent_at, WhatsAppMessage.id)
    )

  async def latest(
    self,
    user_id: UUID,
    *,
    chat_id: str | None = None,
    sent_from: datetime | None = None,
    sent_before: datetime | None = None,
    arrived_since: datetime | None = None,
    offset: int,
    limit: int,
  ) -> Sequence[WhatsAppMessage]:
    """The latest first."""
    statement = self.get_base_statement().where(WhatsAppMessage.user_id == user_id)
    if chat_id is not None:
      statement = statement.where(WhatsAppMessage.chat_id == chat_id)
    if sent_from is not None:
      statement = statement.where(WhatsAppMessage.sent_at >= sent_from)
    if sent_before is not None:
      statement = statement.where(WhatsAppMessage.sent_at < sent_before)
    if arrived_since is not None:
      statement = statement.where(_arrived(arrived_since))
    return await self.get_all(statement.order_by(WhatsAppMessage.sent_at.desc(), WhatsAppMessage.id).offset(offset).limit(limit))
