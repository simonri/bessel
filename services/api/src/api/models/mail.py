from datetime import datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import TIMESTAMP, BigInteger, Boolean, ForeignKey, Index, Integer, LargeBinary, String, Text, UniqueConstraint, Uuid, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import Model, RecordModel


class MailProvider(StrEnum):
  google = "google"
  icloud = "icloud"


class FolderRole(StrEnum):
  inbox = "inbox"
  sent = "sent"
  drafts = "drafts"
  archive = "archive"
  junk = "junk"
  trash = "trash"


class OutgoingStatus(StrEnum):
  # Can still be called back.
  waiting = "waiting"
  sending = "sending"
  sent = "sent"
  failed = "failed"
  # The connection broke at the moment of sending: it is never sent again by itself.
  unsure = "unsure"


class MailAccount(RecordModel):
  """A connected mailbox. The provider holds the original; the rest of these tables is a copy of it."""

  __tablename__ = "mail_accounts"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  provider: Mapped[MailProvider] = mapped_column(String(20), nullable=False)
  email: Mapped[str] = mapped_column(String(320), nullable=False)
  # iCloud signs in with the Apple address, also when mail goes to a domain of one's own.
  username: Mapped[str] = mapped_column(String(320), nullable=False)
  encrypted_credentials: Mapped[str] = mapped_column(Text, nullable=False)
  # Gmail's place in its change log; None until the first sync.
  history_id: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
  # Gmail's page in the list of older mail while the first sync goes on.
  backfill_cursor: Mapped[str | None] = mapped_column(Text, nullable=True)
  backfilled_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  last_synced_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  # When something in the copy last changed, so an open page knows when to ask again.
  changed_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  sync_error: Mapped[str | None] = mapped_column(Text, nullable=True)
  stale_notified_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  # The provider refused the sign-in: only the user can mend that, so syncing stops.
  needs_reconnect: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))

  __table_args__ = (UniqueConstraint("user_id", "provider", "email", name="mail_accounts_user_id_provider_email_key"),)


class MailFolder(RecordModel):
  """An IMAP folder or a Gmail label."""

  __tablename__ = "mail_folders"

  account_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("mail_accounts.id", ondelete="CASCADE"), nullable=False)
  external_id: Mapped[str] = mapped_column(String(1000), nullable=False)
  name: Mapped[str] = mapped_column(String(500), nullable=False)
  role: Mapped[FolderRole | None] = mapped_column(String(20), nullable=True)
  # IMAP: what the folder looked like when it was last gone through to the end.
  uid_validity: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
  uid_next: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
  mod_seq: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
  remote_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

  __table_args__ = (UniqueConstraint("account_id", "external_id", name="mail_folders_account_id_external_id_key"),)


class MailMessage(RecordModel):
  """What the headers say about a message. Its text is in `MailBody`, encrypted."""

  __tablename__ = "mail_messages"

  account_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("mail_accounts.id", ondelete="CASCADE"), nullable=False)
  # Gmail's id. An IMAP message is known by its folder and uid (`MailPlacement`).
  external_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
  thread_id: Mapped[UUID] = mapped_column(Uuid, nullable=False, index=True)
  message_id: Mapped[str | None] = mapped_column(String(500), nullable=True)
  references: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list, server_default=text("'[]'"))
  # Gmail's labels as they are; which folders that puts the message in is worked out from them.
  labels: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list, server_default=text("'[]'"))
  subject: Mapped[str] = mapped_column(String(1000), nullable=False)
  sender_name: Mapped[str | None] = mapped_column(String(500), nullable=True)
  sender_address: Mapped[str | None] = mapped_column(String(500), nullable=True)
  # {"to": [...], "cc": [...], "reply_to": [...]}, each {"name", "address"}.
  recipients: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
  # When the provider received it; the Date header is whatever the sender wrote.
  received_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), nullable=False)
  size: Mapped[int] = mapped_column(BigInteger, nullable=False)
  unread: Mapped[bool] = mapped_column(Boolean, nullable=False)
  flagged: Mapped[bool] = mapped_column(Boolean, nullable=False)
  automated: Mapped[bool] = mapped_column(Boolean, nullable=False)
  # When `unread` was changed from Bessel: a sync that read the mailbox before that doesn't put it back.
  marked_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  encrypted_snippet: Mapped[str | None] = mapped_column(Text, nullable=True)
  attachments: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, nullable=False, default=list, server_default=text("'[]'"))

  __table_args__ = (
    UniqueConstraint("account_id", "external_id", name="mail_messages_account_id_external_id_key"),
    Index("ix_mail_messages_account_id_received_at", "account_id", "received_at"),
    Index("ix_mail_messages_account_id_message_id", "account_id", "message_id"),
  )


class MailPlacement(Model):
  """A folder a message is in: one with IMAP, any number of labels with Gmail."""

  __tablename__ = "mail_placements"

  message_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("mail_messages.id", ondelete="CASCADE"), primary_key=True)
  folder_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("mail_folders.id", ondelete="CASCADE"), primary_key=True)
  uid: Mapped[int | None] = mapped_column(BigInteger, nullable=True)

  __table_args__ = (UniqueConstraint("folder_id", "uid", name="mail_placements_folder_id_uid_key"),)


class MailBody(Model):
  """The text of a message from the last year, compressed and encrypted. Older mail is read from the provider."""

  __tablename__ = "mail_bodies"

  message_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("mail_messages.id", ondelete="CASCADE"), primary_key=True)
  encrypted: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)


class MailOutgoing(RecordModel):
  """A mail the user has sent, on its way out. Built once, so however often sending is tried it is the same message."""

  __tablename__ = "mail_outgoing"

  account_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("mail_accounts.id", ondelete="CASCADE"), nullable=False, index=True)
  status: Mapped[OutgoingStatus] = mapped_column(String(20), nullable=False)
  send_at: Mapped[datetime] = mapped_column(TIMESTAMP(timezone=True), nullable=False)
  started_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  sent_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default=text("0"))
  error: Mapped[str | None] = mapped_column(Text, nullable=True)
  message_id: Mapped[str] = mapped_column(String(500), nullable=False)
  # The conversation it answers in.
  thread_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
  # What was typed, to go on writing if it is called back.
  encrypted_letter: Mapped[str] = mapped_column(Text, nullable=False)
  encrypted_raw: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
  # Gmail's id of the mail that is answered, to find the conversation by.
  answers_external_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
  # Gmail sends a draft once and only once, so it is made first and its id kept.
  draft_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
  # A copy is in Sent. Gmail does that itself.
  filed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))


class MailFile(RecordModel):
  """A file the user has put in a mail that isn't sent yet. The built message has a copy of its own; this one is kept so
  that a mail called back still has its files, and goes once it is sent."""

  __tablename__ = "mail_files"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  outgoing_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("mail_outgoing.id", ondelete="SET NULL"), nullable=True, index=True)
  name: Mapped[str] = mapped_column(String(255), nullable=False)
  content_type: Mapped[str] = mapped_column(String(100), nullable=False)
  size: Mapped[int] = mapped_column(Integer, nullable=False)
  encrypted: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
