from datetime import date
from uuid import UUID

from sqlalchemy import Date, ForeignKey, Integer, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class PageVisit(RecordModel):
  """How many times the user opened a page of Bessel on a day: what isn't used can go."""

  __tablename__ = "page_visits"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
  day: Mapped[date] = mapped_column(Date, nullable=False)
  page: Mapped[str] = mapped_column(String(40), nullable=False)
  visits: Mapped[int] = mapped_column(Integer, nullable=False)

  __table_args__ = (UniqueConstraint("user_id", "day", "page", name="page_visits_user_id_day_page_key"),)
