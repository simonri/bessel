from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import EmailStr, Field, StringConstraints

from api.common.schemas import Schema
from api.models.mail import FolderRole, MailProvider

Words = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=200, pattern=r"^[^\x00-\x1f]+$")]


class MailDetectRequest(Schema):
  email: EmailStr


class MailDetectResponse(Schema):
  provider: MailProvider | None = Field(description="Who to connect to, or null when Bessel can't yet.")
  name: str | None = Field(description="Who runs the mail for the address, when that could be found out.")
  connected: bool = Field(description="This mailbox is already connected.")
  reuses_calendar: bool = Field(description="iCloud: the password the calendar is connected with works here too, so none is needed.")
  needs_apple_address: bool = Field(description="iCloud on a domain of one's own: signing in takes the Apple address.")


class MailAuthorizeResponse(Schema):
  url: str


class MailGoogleCallbackRequest(Schema):
  code: str = Field(min_length=1, max_length=2000)
  state: str = Field(min_length=1, max_length=2000)


class MailICloudConnectRequest(Schema):
  email: EmailStr
  apple_address: EmailStr | None = Field(default=None, description="The @icloud.com address to sign in with, when `email` is on another domain.")
  app_password: str | None = Field(default=None, max_length=100, description="Left out to use the one the calendar is connected with.")


class MailFolderSchema(Schema):
  id: UUID
  name: str
  role: FolderRole | None = Field(description="Null for a folder or label of the user's own.")
  unread: int = Field(description="Conversations with something unread.")


class MailAccountSchema(Schema):
  id: UUID
  provider: MailProvider
  email: str
  folders: list[MailFolderSchema]
  message_count: int
  fetching: bool = Field(description="Mail from the last year is still being fetched.")
  last_synced_at: datetime | None
  changed_at: datetime | None = Field(description="When something in it last changed: ask for the lists again.")
  error: str | None = Field(description="Why no new mail arrives, once that has gone on for a while.")
  needs_reconnect: bool


class MailSettings(Schema):
  show_pictures: bool = Field(description="Fetch a mail's pictures from the web without asking. The sender then sees that it was opened.")


class MailAccountListResponse(MailSettings):
  accounts: list[MailAccountSchema]


class MailPersonSchema(Schema):
  name: str | None
  address: str


class MailThreadSchema(Schema):
  id: UUID
  account_id: UUID
  subject: str
  people: list[MailPersonSchema] = Field(description="Who wrote in it, the latest last; whom it went to, in Sent and Drafts.")
  snippet: str | None = Field(description="The first words of the latest message; null when its text isn't kept.")
  last_at: datetime
  message_count: int
  unread: bool
  flagged: bool
  has_attachments: bool


class MailThreadListResponse(Schema):
  threads: list[MailThreadSchema]
  next_cursor: str | None


class MailSearchRequest(Schema):
  query: Words


class MailSearchResponse(Schema):
  threads: list[MailThreadSchema]
  failed: list[str] = Field(description="Accounts that couldn't be searched.")


class MailOlderRequest(Schema):
  role: FolderRole | None = None
  folder_id: UUID | None = None
  account_id: UUID | None = None


class MailOlderResponse(Schema):
  added: int
  more: bool = Field(description="There is still older mail.")
  failed: list[str] = Field(description="Accounts that didn't answer.")


class MailAttachmentSchema(Schema):
  number: int = Field(description="Its place in the message, to fetch it by.")
  name: str
  content_type: str
  size: int
  content_id: str | None = Field(description="Set on a picture the text shows as `cid:` with this id.")


class MailMessageSchema(Schema):
  id: UUID
  sender: MailPersonSchema | None
  to: list[MailPersonSchema]
  cc: list[MailPersonSchema]
  received_at: datetime
  unread: bool
  draft: bool
  junk: bool = Field(description="In Junk: never fetch its pictures without being asked.")
  text: str
  html: str | None = Field(description="Cleaned of scripts and forms. Pictures from the web are still in it: block them until asked for.")
  has_remote_pictures: bool
  attachments: list[MailAttachmentSchema]
  missing: str | None = Field(description="Why the text couldn't be fetched.")


class MailThreadDetailSchema(Schema):
  id: UUID
  account_id: UUID
  subject: str
  messages: list[MailMessageSchema]


class MailThreadUpdate(Schema):
  unread: bool
