from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import TIMESTAMP, Boolean, Enum, ForeignKey, String, Text, Uuid, false
from sqlalchemy.orm import Mapped, mapped_column

from api.models.base import RecordModel


class WorkStatus(StrEnum):
  ready = "ready"
  # Sent back with what is wrong, until a new version comes.
  changes = "changes"
  approved = "approved"
  discarded = "discarded"


class PreparedWork(RecordModel):
  """Something an assistant did the first part of, waiting on Today for the user to take over, send back or drop."""

  __tablename__ = "prepared_work"

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
  status: Mapped[WorkStatus] = mapped_column(Enum(WorkStatus, name="work_status"), nullable=False, default=WorkStatus.ready)
  title: Mapped[str] = mapped_column(String(200), nullable=False)
  why: Mapped[str] = mapped_column(String(500), nullable=False)
  # What the user does with it: the task it becomes.
  next_step: Mapped[str] = mapped_column(String(200), nullable=False)
  result: Mapped[str] = mapped_column(Text, nullable=False)
  unsure: Mapped[str | None] = mapped_column(String(1000), nullable=True)
  private: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
  task_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
  # The user's own words when sending it back or dropping it.
  note: Mapped[str | None] = mapped_column(Text, nullable=True)
  decided_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
