"""What one click elsewhere does to a task, and how to take it back."""

from datetime import date
from typing import Any

from api.models.question import StepKind
from api.models.task import Task
from api.postgres import AsyncSession
from api.tasks.service import task_service


async def take_step(session: AsyncSession, task: Task, do: StepKind, day: date | None = None) -> dict[str, Any]:
  """Moves, ticks off or cancels a task. Returns what put_back needs."""
  taken = {
    "task_id": str(task.id),
    "do": do,
    "day": day.isoformat() if day else None,
    "day_before": task.due_date.isoformat() if task.due_date else None,
    "status_before": task.status,
  }
  match do:
    case StepKind.move:
      await task_service.update(session, task, {"due_date": day})
    case StepKind.done:
      await task_service.complete(session, task)
    case StepKind.drop:
      await task_service.set_status(session, task, "cancelled")
  return taken


async def put_back(session: AsyncSession, task: Task, taken: dict[str, Any]) -> None:
  """Puts the task back as it was, unless it has changed since."""
  match taken["do"]:
    case StepKind.move if task.due_date == date.fromisoformat(taken["day"]):
      before = taken["day_before"]
      await task_service.update(session, task, {"due_date": date.fromisoformat(before) if before else None})
    case StepKind.done if task.status == "done":
      await task_service.undo_complete(session, task)
      await task_service.set_status(session, task, taken["status_before"])
    case StepKind.drop if task.status == "cancelled":
      await task_service.set_status(session, task, taken["status_before"])
