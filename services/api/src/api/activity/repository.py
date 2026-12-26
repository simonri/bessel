from collections.abc import Sequence
from datetime import date
from typing import Any, NamedTuple
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import Date, Integer, Select, Uuid, and_, cast, delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import ARRAY, insert

from api.common.repository.base import RepositoryBase
from api.models.activity_event import ActivityEvent

SECONDS_PER_DAY = 86400


class ActivityPoint(NamedTuple):
  """What adding up active time needs of an event; the window titles stay in the database."""

  ts: int
  state: str
  app_class: str | None


class StoredEvent(NamedTuple):
  id: UUID
  ts: int
  state: str
  app_class: str | None
  workspace: str | None
  title: str | None

  def repeats(self, other: "StoredEvent") -> bool:
    return self[2:] == other[2:]


class ActivityDay(NamedTuple):
  """A UTC day of one source: `day` counts from the epoch."""

  user_id: UUID
  source: str
  day: int


class ActivityRepository(RepositoryBase[ActivityEvent]):
  model = ActivityEvent

  async def insert_events_ignoring_duplicates(self, rows: list[dict[str, Any]]) -> int:
    """Insert event rows, skipping duplicates on (user_id, source, local_id). Returns the number inserted."""
    statement = insert(ActivityEvent).values(rows).on_conflict_do_nothing(constraint="activity_events_user_id_source_local_id_key").returning(ActivityEvent.id)
    result = await self.session.execute(statement)
    return len(result.fetchall())

  async def get_events_in_range(self, user_id: UUID, start_ts: int, end_ts: int, source: str) -> list[ActivityPoint]:
    statement = (
      select(ActivityEvent.ts, ActivityEvent.state, ActivityEvent.app_class)
      .where(ActivityEvent.user_id == user_id)
      .where(ActivityEvent.source == source)
      .where(ActivityEvent.ts >= start_ts)
      .where(ActivityEvent.ts < end_ts)
      .order_by(ActivityEvent.ts)
    )
    result = await self.session.execute(statement)
    return [ActivityPoint(*row) for row in result]

  async def get_last_event_before(self, user_id: UUID, ts: int, source: str) -> ActivityPoint | None:
    """Most recent event strictly before `ts`, used to seed the state that carried into a window."""
    statement = (
      select(ActivityEvent.ts, ActivityEvent.state, ActivityEvent.app_class)
      .where(ActivityEvent.user_id == user_id)
      .where(ActivityEvent.source == source)
      .where(ActivityEvent.ts < ts)
      .order_by(ActivityEvent.ts.desc())
      .limit(1)
    )
    result = await self.session.execute(statement)
    row = result.first()
    return ActivityPoint(*row) if row is not None else None

  async def get_sources(self, user_id: UUID) -> list[str]:
    """Return the user's sources ordered by most recent activity."""
    # Jumps from one source to the next in the index: there are a few, among hundreds of thousands of events.
    owned = ActivityEvent.user_id == user_id
    found = select(select(func.min(ActivityEvent.source)).where(owned).scalar_subquery().label("source")).cte("found", recursive=True)
    following = select(func.min(ActivityEvent.source)).where(owned, ActivityEvent.source > found.c.source).correlate(found).scalar_subquery()
    found = found.union_all(select(following).where(found.c.source.is_not(None)))
    latest = select(func.max(ActivityEvent.ts)).where(owned, ActivityEvent.source == found.c.source).correlate(found).scalar_subquery()
    result = await self.session.execute(select(found.c.source).where(found.c.source.is_not(None)).order_by(latest.desc()))
    return list(result.scalars().all())

  async def get_active_periods(
    self, user_id: UUID, sources: Sequence[str], start_ts: int, end_ts: int, *, tail_ts: int, max_gap: int, period_break: int
  ) -> list[tuple[int, int]]:
    """What `ActivityService.active_periods` makes of the segments of all `sources`, added up by the database: a month
    is tens of thousands of events and a hundred periods."""
    segments = self._segments(user_id, sources, start_ts, end_ts, tail_ts=tail_ts, max_gap=max_gap).cte("segments")
    used_until = func.max(segments.c.end_ts).over(order_by=(segments.c.start_ts, segments.c.end_ts), rows=(None, -1))
    marked = select(segments, func.coalesce((segments.c.start_ts - used_until > period_break).cast(Integer), 1).label("begins")).cte("marked")
    numbered = select(
      marked.c.start_ts, marked.c.end_ts, func.sum(marked.c.begins).over(order_by=(marked.c.start_ts, marked.c.end_ts), rows=(None, 0)).label("period")
    ).cte("numbered")
    statement = select(func.min(numbered.c.start_ts), func.max(numbered.c.end_ts)).group_by(numbered.c.period).order_by(numbered.c.period)
    return [(begins, ends) for begins, ends in await self.session.execute(statement)]

  async def get_active_days(self, user_id: UUID, sources: Sequence[str], start_ts: int, end_ts: int, tz: ZoneInfo, *, tail_ts: int, max_gap: int) -> set[date]:
    """The local days on which a segment of any of `sources` starts."""
    segments = self._segments(user_id, sources, start_ts, end_ts, tail_ts=tail_ts, max_gap=max_gap).subquery("segments")
    day = cast(func.timezone(tz.key, func.to_timestamp(segments.c.start_ts)), Date)
    return set((await self.session.execute(select(day).distinct())).scalars().all())

  def _segments(self, user_id: UUID, sources: Sequence[str], start_ts: int, end_ts: int, *, tail_ts: int, max_gap: int) -> Select[tuple[int, int]]:
    """`ActivityService.get_active_segments` for several sources at once. An event more than `max_gap` before the window
    can't reach into it, so none earlier is read."""
    following = func.lead(ActivityEvent.ts).over(partition_by=ActivityEvent.source, order_by=ActivityEvent.ts)
    events = (
      select(ActivityEvent.state, ActivityEvent.ts, func.coalesce(following, tail_ts).label("next_ts"))
      .where(ActivityEvent.user_id == user_id, ActivityEvent.source.in_(sources), ActivityEvent.ts > start_ts - max_gap, ActivityEvent.ts < end_ts)
      .subquery("events")
    )
    begins = func.greatest(events.c.ts, start_ts)
    ends = func.least(events.c.ts + max_gap, events.c.next_ts, end_ts)
    return select(begins.label("start_ts"), ends.label("end_ts")).where(and_(events.c.state == "active", ends > begins))

  async def forget_titles_before(self, ts: int) -> int:
    """Blanks the window titles of events before `ts`, keeping the app, workspace and time. Returns how many were blanked."""
    return await self.execute_for_rowcount(update(ActivityEvent).where(ActivityEvent.ts < ts, ActivityEvent.title.is_not(None)).values(title=None))

  async def get_repetitive_days(self, before_ts: int, *, max_gap: int, slot: int) -> list[ActivityDay]:
    """The days with an event before `before_ts` that `ActivityService.consolidate_day` would remove, oldest first."""
    at = {"partition_by": (ActivityEvent.user_id, ActivityEvent.source), "order_by": ActivityEvent.ts}
    said = (ActivityEvent.state, ActivityEvent.app_class, ActivityEvent.workspace, ActivityEvent.title)
    events = (
      select(
        ActivityEvent.user_id,
        ActivityEvent.source,
        ActivityEvent.ts,
        ActivityEvent.state,
        func.lag(ActivityEvent.ts).over(**at).label("previous_ts"),
        func.lead(ActivityEvent.ts).over(**at).label("next_ts"),
        and_(*(column.is_not_distinct_from(func.lag(column).over(**at)) for column in said)).label("repeats"),
      )
      # A little past the cutoff, as the last event before it needs the one that follows.
      .where(ActivityEvent.ts < before_ts + max_gap)
      .subquery("events")
    )
    day = (events.c.ts // SECONDS_PER_DAY).label("day")
    statement = (
      select(events.c.user_id, events.c.source, day)
      .where(
        events.c.repeats,
        events.c.ts < before_ts,
        events.c.previous_ts < events.c.ts,
        events.c.next_ts > events.c.ts,
        events.c.previous_ts // slot == events.c.ts // slot,
        or_(events.c.state == "idle", events.c.next_ts - events.c.previous_ts <= max_gap),
      )
      .distinct()
      .order_by(day, events.c.user_id, events.c.source)
    )
    return [ActivityDay(*row) for row in await self.session.execute(statement)]

  async def get_stored_day(self, day: ActivityDay) -> list[StoredEvent]:
    """The day's events in order, and the one that follows them."""
    columns = select(ActivityEvent.id, ActivityEvent.ts, ActivityEvent.state, ActivityEvent.app_class, ActivityEvent.workspace, ActivityEvent.title).where(
      ActivityEvent.user_id == day.user_id, ActivityEvent.source == day.source
    )
    start_ts, end_ts = day.day * SECONDS_PER_DAY, (day.day + 1) * SECONDS_PER_DAY
    within = await self.session.execute(columns.where(ActivityEvent.ts >= start_ts, ActivityEvent.ts < end_ts).order_by(ActivityEvent.ts))
    following = await self.session.execute(columns.where(ActivityEvent.ts >= end_ts).order_by(ActivityEvent.ts).limit(1))
    return [StoredEvent(*row) for row in (*within, *following)]

  async def delete_events(self, ids: Sequence[UUID]) -> int:
    return await self.execute_for_rowcount(delete(ActivityEvent).where(ActivityEvent.id == func.any(cast(list(ids), ARRAY(Uuid)))))
