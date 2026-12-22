from datetime import timedelta
from uuid import UUID

from api.common.encryption import decrypt, encrypt
from api.common.utils import generate_uuid, utc_now
from api.ingest_tokens.repository import IngestTokenRepository
from api.postgres import AsyncSession
from api.whatsapp.repository import WhatsAppRepository
from api.whatsapp.schemas import IncomingMessage, WhatsAppChat, WhatsAppStatus, WhatsAppText

KEPT_FOR = timedelta(days=14)

# The name of the token the reader signs in with, by which its last sign of life is known.
READER = "whatsapp"


class WhatsAppService:
  async def receive(self, session: AsyncSession, user_id: UUID, messages: list[IncomingMessage]) -> None:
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

  async def status(self, session: AsyncSession, user_id: UUID) -> WhatsAppStatus:
    tokens = await IngestTokenRepository.from_session(session).list_active_for_user(user_id)
    return WhatsAppStatus(
      last_heard_at=next((t.last_used_at for t in tokens if t.name == READER), None),
      messages=await WhatsAppRepository.from_session(session).count(user_id),
      kept_for_days=KEPT_FOR.days,
    )

  async def chats(self, session: AsyncSession, user_id: UUID, days: int) -> list[WhatsAppChat]:
    rows = await WhatsAppRepository.from_session(session).chats(user_id, utc_now() - timedelta(days=days))
    return [
      WhatsAppChat(chat_id=chat_id, name=name, is_group=is_group, messages=messages, first_at=first_at, last_at=last_at)
      for chat_id, name, is_group, messages, first_at, last_at in rows
    ]

  async def read(self, session: AsyncSession, user_id: UUID, chat_id: str, days: int, *, offset: int, limit: int) -> list[WhatsAppText]:
    rows = await WhatsAppRepository.from_session(session).in_chat(user_id, chat_id, utc_now() - timedelta(days=days), offset=offset, limit=limit)
    return [WhatsAppText(at=row.sent_at, sender=row.sender, text=decrypt(row.encrypted_text)) for row in rows]


whatsapp_service = WhatsAppService()
