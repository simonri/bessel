from collections.abc import Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Row, delete, func, select, tuple_
from sqlalchemy.dialects.postgresql import insert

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

  async def remove_older_than(self, day: datetime) -> int:
    return await self.execute_for_rowcount(delete(WhatsAppMessage).where(WhatsAppMessage.created_at < day))

  async def count(self, user_id: UUID) -> int:
    return (await self.session.execute(select(func.count()).select_from(WhatsAppMessage).where(WhatsAppMessage.user_id == user_id))).scalar_one()

  async def chats(self, user_id: UUID, since: datetime) -> Sequence[Row[Any]]:
    """The chats with messages that came in after `since`, the most recently active first."""
    last = func.max(WhatsAppMessage.sent_at)
    statement = (
      select(WhatsAppMessage.chat_id, func.max(WhatsAppMessage.chat_name), WhatsAppMessage.is_group, func.count(), func.min(WhatsAppMessage.sent_at), last)
      .where(WhatsAppMessage.user_id == user_id, WhatsAppMessage.created_at >= since)
      .group_by(WhatsAppMessage.chat_id, WhatsAppMessage.is_group)
      .order_by(last.desc(), WhatsAppMessage.chat_id)
    )
    return (await self.session.execute(statement)).all()

  async def in_chat(self, user_id: UUID, chat_id: str, since: datetime, *, offset: int, limit: int) -> Sequence[WhatsAppMessage]:
    statement = (
      self.get_base_statement()
      .where(WhatsAppMessage.user_id == user_id, WhatsAppMessage.chat_id == chat_id, WhatsAppMessage.created_at >= since)
      .order_by(WhatsAppMessage.sent_at, WhatsAppMessage.id)
      .offset(offset)
      .limit(limit)
    )
    return await self.get_all(statement)
