from datetime import date, datetime
from enum import StrEnum
from typing import Annotated
from uuid import UUID

from pydantic import Field

from api.common.pagination import ListResource
from api.common.schemas import IDSchema, Schema, TimestampedSchema
from api.models.task import Assignee


class TaskStatus(StrEnum):
  todo = "todo"
  in_progress = "in_progress"
  # Work finished (often by an agent) that waits for the user to check it.
  in_review = "in_review"
  done = "done"
  cancelled = "cancelled"


# Still waiting on someone: shown on boards and counted as open work.
OPEN_TASK_STATUSES = (TaskStatus.todo, TaskStatus.in_progress, TaskStatus.in_review)


class TaskPriority(int):
  """0=none, 1=low, 2=medium, 3=high, 4=urgent"""


class RruleFrequency(StrEnum):
  daily = "daily"
  weekly = "weekly"
  monthly = "monthly"
  yearly = "yearly"


class TaskAttachmentSchema(IDSchema, TimestampedSchema):
  task_id: UUID = Field(description="ID of the task this attachment belongs to.")
  filename: str = Field(description="Original filename.")
  content_type: str = Field(description="MIME type of the file.")
  size_bytes: int = Field(description="File size in bytes.")


class TaskSchema(IDSchema, TimestampedSchema):
  title: str = Field(description="Task title.")
  description: str | None = Field(default=None, description="Task description.")
  status: TaskStatus = Field(default=TaskStatus.todo, description="Task status.")
  priority: int = Field(default=0, description="Priority (0=none, 1=low, 2=medium, 3=high, 4=urgent).")

  due_date: date | None = Field(default=None, description="Due date.")
  completed_at: datetime | None = Field(default=None, description="Completion timestamp.")

  project: str | None = Field(default=None, description="Project name.")
  position: float = Field(default=0, description="Position for ordering within a status column.")

  assignee: Assignee = Field(default=Assignee.me, description="Who does it. What Claude has starts on its next scheduled run.")
  returned_reason: str | None = Field(default=None, description="Why Claude gave it back, or what it needs to know.")

  is_recurring: bool = Field(default=False, description="Whether this task recurs.")
  rrule_frequency: RruleFrequency | None = Field(default=None, description="Recurrence frequency.")
  rrule_interval: int | None = Field(default=None, description="Recurrence interval.")
  rrule_day_of_week: int | None = Field(default=None, description="Day of week for weekly recurrence (0=Mon, 6=Sun).")
  rrule_day_of_month: int | None = Field(default=None, description="Day of month for monthly recurrence (1-31).")

  parent_task_id: UUID | None = Field(default=None, description="Parent task ID for recurring chain.")

  attachments: list[TaskAttachmentSchema] = Field(default_factory=list, description="Image attachments.")


# Bounded to what fits: an interval past a few years overflowed the date
# arithmetic of the next occurrence (a 500 on completing it), and notes had no end.
MAX_DESCRIPTION = 20_000
Description = Annotated[str, Field(max_length=MAX_DESCRIPTION)]
Interval = Annotated[int, Field(ge=1, le=365)]
MAX_REORDER = 1000


class TaskCreate(Schema):
  title: str = Field(max_length=500, description="Task title.")
  description: Description | None = Field(default=None)
  status: TaskStatus = Field(default=TaskStatus.todo)
  priority: int = Field(default=0, ge=0, le=4)

  due_date: date | None = Field(default=None)

  project: str | None = Field(default=None, max_length=100)
  position: float | None = Field(default=None)
  assignee: Assignee = Field(default=Assignee.me)

  is_recurring: bool = Field(default=False)
  rrule_frequency: RruleFrequency | None = Field(default=None)
  rrule_interval: Interval | None = Field(default=None)
  rrule_day_of_week: int | None = Field(default=None, ge=0, le=6)
  rrule_day_of_month: int | None = Field(default=None, ge=1, le=31)


class TaskUpdate(Schema):
  title: str | None = Field(default=None, max_length=500)
  description: Description | None = Field(default=None)
  status: TaskStatus | None = Field(default=None)
  priority: int | None = Field(default=None, ge=0, le=4)

  due_date: date | None = Field(default=None)

  project: str | None = Field(default=None, max_length=100)
  position: float | None = Field(default=None)
  assignee: Assignee | None = Field(default=None, description="Setting it, to either, also clears `returned_reason`.")

  is_recurring: bool | None = Field(default=None)
  rrule_frequency: RruleFrequency | None = Field(default=None)
  rrule_interval: Interval | None = Field(default=None)
  rrule_day_of_week: int | None = Field(default=None, ge=0, le=6)
  rrule_day_of_month: int | None = Field(default=None, ge=1, le=31)


class TaskReorderItem(Schema):
  id: UUID
  position: float
  status: TaskStatus | None = Field(default=None)


class TaskListResponse(ListResource[TaskSchema]):
  pass


class TaskCompleteResponse(Schema):
  completed_task: TaskSchema
  next_task: TaskSchema | None = Field(default=None, description="Next recurring instance, if applicable.")
