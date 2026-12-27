from datetime import date, datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter

from api.models.user import User
from api.postgres import DBSession
from api.subscriptions.schemas import SubscriptionCreate, SubscriptionSchema, SubscriptionsResponse, SubscriptionUpdate
from api.subscriptions.service import subscription_service
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])


def _today(user: User) -> date:
  return datetime.now(ZoneInfo(user.timezone or "UTC")).date()


@router.get("", summary="List Subscriptions", response_model=SubscriptionsResponse)
async def list_subscriptions(session: DBSession, current_user: CurrentDBUser) -> SubscriptionsResponse:
  """What the user pays for on terms: the price now and later, the next payment, and the last day to leave."""
  return await subscription_service.overview(session, current_user, _today(current_user))


@router.post("", summary="Create Subscription", response_model=SubscriptionSchema, status_code=201)
async def create_subscription(body: SubscriptionCreate, session: DBSession, current_user: CurrentDBUser) -> SubscriptionSchema:
  return await subscription_service.create(session, current_user, body, _today(current_user))


@router.patch("/{subscription_id}", summary="Update Subscription", response_model=SubscriptionSchema)
async def update_subscription(subscription_id: UUID, body: SubscriptionUpdate, session: DBSession, current_user: CurrentDBUser) -> SubscriptionSchema:
  """Changes only what is sent, and keeps what it was."""
  return await subscription_service.update(session, current_user, subscription_id, body, _today(current_user))


@router.post("/{subscription_id}/undo", summary="Undo Subscription Change", response_model=SubscriptionSchema)
async def undo_subscription_change(subscription_id: UUID, session: DBSession, current_user: CurrentDBUser) -> SubscriptionSchema:
  """Takes back the latest change, whoever made it."""
  return await subscription_service.undo(session, current_user, subscription_id, _today(current_user))


@router.delete("/{subscription_id}", summary="Remove Subscription", status_code=204)
async def remove_subscription(subscription_id: UUID, session: DBSession, current_user: CurrentDBUser) -> None:
  """Off the list, and not added again by an assistant. Cancels nothing."""
  await subscription_service.remove(session, current_user, subscription_id)


@router.post("/{subscription_id}/restore", summary="Restore Subscription", response_model=SubscriptionSchema)
async def restore_subscription(subscription_id: UUID, session: DBSession, current_user: CurrentDBUser) -> SubscriptionSchema:
  return await subscription_service.restore(session, current_user, subscription_id, _today(current_user))
