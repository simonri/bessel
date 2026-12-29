from uuid import UUID

from fastapi import APIRouter

from api.postgres import DBSession
from api.prepared.schemas import ApprovedWork, PreparedWorkResponse, WorkApproval, WorkDecision
from api.prepared.service import prepared_work_service
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/prepared", tags=["prepared"])


@router.get("", summary="List Prepared Work", response_model=PreparedWorkResponse)
async def list_prepared_work(session: DBSession, current_user: CurrentDBUser) -> PreparedWorkResponse:
  """What assistants did the first part of and left for the user, the oldest first."""
  return await prepared_work_service.waiting(session, current_user)


@router.post("/{work_id}/approve", summary="Approve Prepared Work", response_model=ApprovedWork)
async def approve_prepared_work(work_id: UUID, session: DBSession, current_user: CurrentDBUser, approval: WorkApproval | None = None) -> ApprovedWork:
  """Moves the result into a task, for the user to go on with, or ticks the task off. Nothing is sent, booked or paid."""
  return await prepared_work_service.approve(session, current_user, work_id, done=approval is not None and approval.done)


@router.patch("/{work_id}", summary="Decide On Prepared Work", status_code=204)
async def decide_on_prepared_work(work_id: UUID, decision: WorkDecision, session: DBSession, current_user: CurrentDBUser) -> None:
  """Send it back with what should be different, drop it, or take either back."""
  await prepared_work_service.decide(session, current_user, work_id, decision)
