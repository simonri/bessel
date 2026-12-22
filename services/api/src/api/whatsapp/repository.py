from collections.abc import Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Row, delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import aggregate_order_by, insert

from api.common.repository.base import RepositoryBase
from api.models.whatsapp_message import WhatsAppMessage


class WhatsAppRepository(RepositoryBase[WhatsAppMessage]):
  model = WhatsAppMessage

  async def save(self, rows: list[dict[str, Any]]) -> None:
    """A message that is already there gets its new text and names, but keeps the day it came in."""
    statement = insert(WhatsAppMessage).values(rows)
    changed = {name: statement.excluded[name] for name in ("chat_name", "sender", "encrypted_text")}
    await self.session.execute(statement.on_conflict_do_update(constraint="whatsapp_messages_user_id_chat_id_message_id_key", set_=changed))

  async def remove(self, user_id: UUID, keys: list[tuple[str, str]]) -> None:
    where = tuple_(WhatsAppMessage.chat_id, WhatsAppMessage.message_id).in_(keys)
    await self.session.execute(delete(WhatsAppMessage).where(WhatsAppMessage.user_id == user_id, where))

  async def remove_all(self, user_id: UUID) -> None:
    await self.session.execute(delete(WhatsAppMessage).where(WhatsAppMessage.user_id == user_id))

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
      statement = statement.where(WhatsAppMessage.created_at >= arrived_since)
    if name:
      statement = statement.having(current_name.icontains(name, autoescape=True))
    return (await self.session.execute(statement)).all()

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
      statement = statement.where(WhatsAppMessage.created_at >= arrived_since)
    return await self.get_all(statement.order_by(WhatsAppMessage.sent_at.desc(), WhatsAppMessage.id).offset(offset).limit(limit))
