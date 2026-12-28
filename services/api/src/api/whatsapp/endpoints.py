from fastapi import APIRouter

from api.ingest_tokens.dependencies import IngestUserId
from api.postgres import DBSession
from api.users.dependencies import CurrentDBUser
from api.whatsapp.repository import WhatsAppRepository
from api.whatsapp.schemas import IncomingMessages, WhatsAppStatus
from api.whatsapp.service import whatsapp_service

router = APIRouter(prefix="/whatsapp", tags=["whatsapp"])


@router.get("", summary="Get WhatsApp Status", response_model=WhatsAppStatus)
async def get_whatsapp_status(session: DBSession, current_user: CurrentDBUser) -> WhatsAppStatus:
  return await whatsapp_service.status(session, current_user.id)


@router.post("/messages", summary="Receive WhatsApp Messages", status_code=204)
async def receive_whatsapp_messages(body: IncomingMessages, session: DBSession, user_id: IngestUserId) -> None:
  await whatsapp_service.receive(session, user_id, body.messages, body.reactions)


@router.delete("/messages", summary="Delete WhatsApp Messages", status_code=204)
async def delete_whatsapp_messages(session: DBSession, current_user: CurrentDBUser) -> None:
  await WhatsAppRepository.from_session(session).remove_all(current_user.id)
