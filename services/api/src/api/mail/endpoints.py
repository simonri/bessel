from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, UploadFile

from api.common.uploads import read_upload
from api.common.utils import utc_now
from api.exceptions import ResourceNotFound
from api.mail.accounts import mail_account_service
from api.mail.moving import mail_moving_service
from api.mail.reading import mail_reading_service
from api.mail.repository import MailAccountRepository, MailFileRepository, MailMessageRepository
from api.mail.schemas import (
  MailAccountListResponse,
  MailAccountSchema,
  MailAuthorizeResponse,
  MailCheckResponse,
  MailDetectRequest,
  MailDetectResponse,
  MailFileSchema,
  MailGoogleCallbackRequest,
  MailICloudConnectRequest,
  MailLetter,
  MailMoveRequest,
  MailMoveResponse,
  MailOlderRequest,
  MailOlderResponse,
  MailOutgoingListResponse,
  MailOutgoingSchema,
  MailPeopleResponse,
  MailPersonSchema,
  MailPutBackRequest,
  MailSearchRequest,
  MailSearchResponse,
  MailSettings,
  MailThreadDetailSchema,
  MailThreadListResponse,
  MailThreadUpdate,
)
from api.mail.sending import MAX_FILES_BYTES, mail_sending_service
from api.mail.tasks import request_check
from api.models.mail import FolderRole, MailAccount
from api.postgres import AsyncSession, DBSession
from api.redis import Redis, get_redis
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/mail", tags=["mail"])


@router.post("/detect", summary="Find Mail Provider", response_model=MailDetectResponse)
async def detect_mail_provider(body: MailDetectRequest, session: DBSession, current_user: CurrentDBUser) -> MailDetectResponse:
  return await mail_account_service.detect(session, current_user.id, body.email)


@router.get("/accounts", summary="List Mail Accounts", response_model=MailAccountListResponse)
async def list_mail_accounts(session: DBSession, current_user: CurrentDBUser) -> MailAccountListResponse:
  accounts = await MailAccountRepository.from_session(session).list_for_user(current_user.id)
  return MailAccountListResponse(accounts=await mail_account_service.schemas(session, accounts), show_pictures=current_user.mail_pictures)


@router.put("/settings", summary="Change Mail Settings", response_model=MailSettings)
async def change_mail_settings(body: MailSettings, session: DBSession, current_user: CurrentDBUser) -> MailSettings:
  current_user.mail_pictures = body.show_pictures
  await session.flush()
  return body


async def _one(session: AsyncSession, account: MailAccount) -> MailAccountSchema:
  [schema] = await mail_account_service.schemas(session, [account])
  return schema


@router.get("/google/authorize", summary="Start Gmail Connection", response_model=MailAuthorizeResponse)
async def start_mail_google_connect(current_user: CurrentDBUser, email: Annotated[str | None, Query(max_length=320)] = None) -> MailAuthorizeResponse:
  return MailAuthorizeResponse(url=mail_account_service.google_url(current_user.id, email))


@router.post("/google/callback", summary="Complete Gmail Connection", response_model=MailAccountSchema, status_code=201)
async def complete_mail_google_connect(body: MailGoogleCallbackRequest, session: DBSession, current_user: CurrentDBUser) -> MailAccountSchema:
  return await _one(session, await mail_account_service.connect_google(session, current_user.id, code=body.code, state=body.state))


@router.post("/icloud", summary="Connect iCloud Mail", response_model=MailAccountSchema, status_code=201)
async def connect_mail_icloud(body: MailICloudConnectRequest, session: DBSession, current_user: CurrentDBUser) -> MailAccountSchema:
  account = await mail_account_service.connect_icloud(session, current_user.id, email=body.email, apple_address=body.apple_address, password=body.app_password)
  return await _one(session, account)


@router.delete("/accounts/{account_id}", summary="Disconnect Mail Account", status_code=204)
async def disconnect_mail_account(account_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  await mail_account_service.disconnect(session, await MailAccountRepository.from_session(session).get_owned(account_id, current_user.id))


@router.post("/check", summary="Check For New Mail", status_code=202)
async def check_mail(session: DBSession, current_user: CurrentDBUser, redis: Annotated[Redis, Depends(get_redis)]) -> MailCheckResponse:
  """Asked for by a page that is open. Answers at once: an account is done when its `last_synced_at` is after `asked_at`,
  and what is new shows in its `changed_at`."""
  asked_at = utc_now()
  accounts = [a for a in await MailAccountRepository.from_session(session).list_for_user(current_user.id) if not a.needs_reconnect]
  return MailCheckResponse(asked_at=asked_at, account_ids=[a.id for a in accounts if await request_check(redis, a.id, a.provider)])


@router.get("/threads", summary="List Mail Conversations", response_model=MailThreadListResponse)
async def list_mail_threads(
  session: DBSession,
  current_user: CurrentDBUser,
  role: FolderRole | None = None,
  folder_id: UUID | None = None,
  account_id: UUID | None = None,
  search: Annotated[str | None, Query(max_length=200, pattern=r"^[^\x00]*$", description="Words in the subject or the sender.")] = None,
  unread: bool = False,
  people: Annotated[bool, Query(description="Only conversations a person wrote in, not newsletters, receipts and the like.")] = False,
  cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> MailThreadListResponse:
  return await mail_reading_service.list_threads(
    session, current_user.id, role=role, folder_id=folder_id, account_id=account_id, search=search, unread=unread, people=people, cursor=cursor
  )


@router.post("/search", summary="Search Mail Texts", response_model=MailSearchResponse)
async def search_mail(body: MailSearchRequest, session: DBSession, current_user: CurrentDBUser) -> MailSearchResponse:
  return await mail_reading_service.search(session, current_user.id, body.query)


@router.post("/older", summary="Fetch Older Mail", response_model=MailOlderResponse)
async def fetch_older_mail(body: MailOlderRequest, session: DBSession, current_user: CurrentDBUser) -> MailOlderResponse:
  if body.role is None and body.folder_id is None:
    raise ResourceNotFound("Say which folder")
  return await mail_reading_service.older(session, current_user.id, role=body.role, folder_id=body.folder_id, account_id=body.account_id)


@router.get("/threads/{thread_id}", summary="Get Mail Conversation", response_model=MailThreadDetailSchema)
async def get_mail_thread(thread_id: UUID, session: DBSession, current_user: CurrentDBUser) -> MailThreadDetailSchema:
  return await mail_reading_service.thread(session, current_user.id, thread_id)


@router.patch("/threads/{thread_id}", summary="Mark Mail Conversation", status_code=204)
async def update_mail_thread(thread_id: UUID, body: MailThreadUpdate, session: DBSession, current_user: CurrentDBUser) -> None:
  await mail_reading_service.mark(session, current_user.id, thread_id, unread=body.unread)


@router.post("/threads/{thread_id}/move", summary="Move Mail Conversation", response_model=MailMoveResponse)
async def move_mail_thread(thread_id: UUID, body: MailMoveRequest, session: DBSession, current_user: CurrentDBUser) -> MailMoveResponse:
  return MailMoveResponse(moved=await mail_moving_service.move(session, current_user.id, thread_id, body.to))


@router.post("/put-back", summary="Put Mail Back", status_code=204)
async def put_mail_back(body: MailPutBackRequest, session: DBSession, current_user: CurrentDBUser) -> None:
  await mail_moving_service.put_back(session, current_user.id, body.moved)


@router.get("/people", summary="Find Mail Recipients", response_model=MailPeopleResponse)
async def find_mail_recipients(
  session: DBSession, current_user: CurrentDBUser, search: Annotated[str, Query(min_length=1, max_length=100, pattern=r"^[^\x00]*$")]
) -> MailPeopleResponse:
  found = await MailMessageRepository.from_session(session).people(current_user.id, search, 8)
  return MailPeopleResponse(people=[MailPersonSchema(name=name, address=address) for name, address in found])


@router.post("/files", summary="Upload Mail File", response_model=MailFileSchema, status_code=201)
async def upload_mail_file(file: UploadFile, session: DBSession, current_user: CurrentDBUser) -> MailFileSchema:
  """Kept for a mail that is being written: until that is sent, or for 30 days."""
  data = await read_upload(file, MAX_FILES_BYTES, f"The file is over {MAX_FILES_BYTES // 1_000_000} MB, which is more than a mail can hold.")
  return MailFileSchema.model_validate(await mail_sending_service.keep_file(session, current_user.id, file.filename or "File", file.content_type, data))


@router.delete("/files/{file_id}", summary="Delete Mail File", status_code=204)
async def delete_mail_file(file_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  await MailFileRepository.from_session(session).delete_owned(file_id, current_user.id)


@router.get("/outgoing", summary="List Outgoing Mail", response_model=MailOutgoingListResponse)
async def list_outgoing_mail(session: DBSession, current_user: CurrentDBUser) -> MailOutgoingListResponse:
  return MailOutgoingListResponse(outgoing=await mail_sending_service.shown(session, current_user.id))


@router.post("/outgoing", summary="Send Mail", response_model=MailOutgoingSchema, status_code=201)
async def send_mail(body: MailLetter, session: DBSession, current_user: CurrentDBUser) -> MailOutgoingSchema:
  """Sent after ten seconds, until when it can be called back. Send an Idempotency-Key, so that a retry isn't another mail."""
  return await mail_sending_service.create(session, current_user, body)


@router.delete("/outgoing/{outgoing_id}", summary="Take Back Mail", status_code=204)
async def take_back_mail(outgoing_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  """Before it is sent; also how one that couldn't be sent is put away."""
  await mail_sending_service.take_back(session, current_user.id, outgoing_id)


@router.get(
  "/messages/{message_id}/attachments/{number}",
  summary="Download Mail Attachment",
  response_class=Response,
  responses={200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}},
)
async def download_mail_attachment(message_id: UUID, number: int, session: DBSession, current_user: CurrentDBUser) -> Response:
  name, _, data = await mail_reading_service.attachment(session, current_user.id, message_id, number)
  # Never the type the sender claims: a page or a script would then open as if it were Bessel's own.
  return Response(
    data,
    media_type="application/octet-stream",
    headers={
      "Content-Disposition": f"attachment; filename*=UTF-8''{quote(name, safe='')}",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  )
