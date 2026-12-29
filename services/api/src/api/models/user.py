from sqlalchemy import Boolean, String, text
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class User(RecordModel):
  __tablename__ = "users"

  auth0_sub: Mapped[str] = mapped_column(String(255), nullable=False, unique=True, index=True)
  email: Mapped[str | None] = mapped_column(String(255), nullable=True)
  # IANA name reported by the user's own apps; lets agents work in local days.
  timezone: Mapped[str | None] = mapped_column(String(64), nullable=True)
  # Fetch a mail's pictures from the web without being asked each time, which tells the sender it was opened.
  mail_pictures: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
