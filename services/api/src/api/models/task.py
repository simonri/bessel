from datetime import date, datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import TIMESTAMP, Boolean, Date, Float, ForeignKey, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from api.models.base import RecordModel
from api.models.project import Project
from api.models.task_attachment import TaskAttachment


class Assignee(StrEnum):
  me = "me"
  claude = "claude"


class Task(RecordModel):
  __tablename__ = "tasks"

  title: Mapped[str] = mapped_column(String(500), nullable=False)
  description: Mapped[str | None] = mapped_column(Text, nullable=True)
  status: Mapped[str] = mapped_column(String(20), nullable=False, default="todo", index=True)
  priority: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

  due_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
  completed_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)

  project_id: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("projects.id"), nullable=True, index=True)
  project_obj: Mapped[Project | None] = relationship("Project", lazy="selectin")
  area: Mapped[str | None] = mapped_column(String(100), nullable=True, index=True)
  position: Mapped[float] = mapped_column(Float, nullable=False, default=0)

  # Who does it. Only the user hands a task to Claude, never an assistant: its text may come from someone else's mail.
  assignee: Mapped[str] = mapped_column(String(10), nullable=False, default=Assignee.me, server_default=Assignee.me)
  assigned_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  # When a run last took it, and how many did without leaving a result.
  taken_at: Mapped[datetime | None] = mapped_column(TIMESTAMP(timezone=True), nullable=True)
  tries: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
  # Why Claude gave it back, or what it needs to know.
  returned_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)

  # Recurrence
  is_recurring: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
  rrule_frequency: Mapped[str | None] = mapped_column(String(20), nullable=True)
  rrule_interval: Mapped[int | None] = mapped_column(Integer, nullable=True, default=1)
  rrule_day_of_week: Mapped[int | None] = mapped_column(Integer, nullable=True)
  rrule_day_of_month: Mapped[int | None] = mapped_column(Integer, nullable=True)

  # Chain linking for recurring instances
  parent_task_id: Mapped[str | None] = mapped_column(Uuid, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True, index=True)

  user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("users.id"), nullable=False, index=True)

  attachments: Mapped[list[TaskAttachment]] = relationship(
    "TaskAttachment", lazy="selectin", cascade="all, delete-orphan", order_by="TaskAttachment.created_at"
  )

  @property
  def project(self) -> str | None:
    return self.project_obj.name if self.project_obj else None
