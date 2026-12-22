from uuid import UUID

from fastapi import APIRouter

from api.postgres import DBSession
from api.prepared.schemas import ApprovedWork, PreparedWorkResponse, WorkDecision
from api.prepared.service import prepared_work_service
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/prepared", tags=["prepared"])


@router.get("", summary="List Prepared Work", response_model=PreparedWorkResponse)
async def list_prepared_work(session: DBSession, current_user: CurrentDBUser) -> PreparedWorkResponse:
  """What assistants did the first part of and left for the user, the oldest first."""
  return await prepared_work_service.waiting(session, current_user)


@router.post("/{work_id}/approve", summary="Approve Prepared Work", response_model=ApprovedWork)
async def approve_prepared_work(work_id: UUID, session: DBSession, current_user: CurrentDBUser) -> ApprovedWork:
  """Moves the result into a task. Nothing is sent, booked or paid."""
  return await prepared_work_service.approve(session, current_user, work_id)


@router.patch("/{work_id}", summary="Decide On Prepared Work", status_code=204)
async def decide_on_prepared_work(work_id: UUID, decision: WorkDecision, session: DBSession, current_user: CurrentDBUser) -> None:
  """Send it back with what should be different, drop it, or take either back."""
  await prepared_work_service.decide(session, current_user, work_id, decision)
