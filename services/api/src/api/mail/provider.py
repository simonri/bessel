"""What both providers give the sync: messages in one shape, and errors that say what to do about them."""

from dataclasses import dataclass, field
from datetime import datetime

from api.mail.messages import Address
from api.models.mail import FolderRole


class MailProviderError(Exception):
  """The provider didn't answer as it should; the next sync tries again."""


class MailAuthError(MailProviderError):
  """The sign-in no longer works, and only the user can mend it."""


class MailBusyError(MailProviderError):
  """Asked too often: wait before the next request."""


class MailSetupError(MailProviderError):
  """Something has to be turned on at the provider first; the message says what."""


class MailRefusedError(MailProviderError):
  """The provider won't take it as it is, so asking again doesn't help; the message says why."""


class MailUnsureError(MailProviderError):
  """It may or may not have been sent, so it must not be sent again."""


@dataclass(frozen=True)
class RemoteFolder:
  external_id: str
  name: str
  role: FolderRole | None


@dataclass(frozen=True)
class RemoteAttachment:
  """`section` is how the provider finds the part again: an IMAP section or Gmail's part id."""

  section: str
  name: str | None
  content_type: str
  size: int
  # Set on a picture the text itself shows.
  content_id: str | None = None
  encoding: str | None = None


@dataclass(frozen=True)
class Content:
  """The parts a reader sees, as the sender wrote them. `html` is untrusted: `html.safe_html` before showing it."""

  text: str = ""
  html: str | None = None


@dataclass(frozen=True)
class RemoteMessage:
  external_id: str | None
  uid: int | None
  folders: frozenset[str]
  # Gmail's own conversation id; with IMAP the headers decide.
  thread_ref: str | None
  message_id: str | None
  references: list[str]
  subject: str
  sender: Address | None
  to: list[Address]
  cc: list[Address]
  reply_to: list[Address]
  received_at: datetime
  size: int
  unread: bool
  flagged: bool
  automated: bool
  # None when only the headers were read.
  content: Content | None
  attachments: list[RemoteAttachment] = field(default_factory=list)
  labels: frozenset[str] = frozenset()
  # The first words as the provider gives them, when the text itself wasn't read.
  preview: str | None = None
