from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import func

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.subscription import Subscription


class SubscriptionRepository(
  RepositoryBase[Subscription],
  RepositoryIDMixin[Subscription, UUID],
  RepositoryUserMixin[Subscription],
):
  model = Subscription

  async def of_user(self, user_id: UUID) -> Sequence[Subscription]:
    return await self.list_for_user(user_id, order_by=func.lower(Subscription.name))

  async def removed(self, user_id: UUID) -> Sequence[Subscription]:
    """What the user took away, so it isn't added again."""
    statement = self.get_base_statement().where(Subscription.user_id == user_id, Subscription.deleted_at.is_not(None))
    return await self.get_all(statement.order_by(func.lower(Subscription.name)))

  async def locked(self, subscription_id: UUID, user_id: UUID) -> Subscription | None:
    """Removed ones too. Held until the transaction ends, so two changes can't overwrite each other's history."""
    statement = self.get_base_statement().where(Subscription.id == subscription_id, Subscription.user_id == user_id)
    return await self.get_one_or_none(statement.with_for_update())
