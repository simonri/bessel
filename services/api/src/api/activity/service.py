import time
from datetime import UTC, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from api.activity.repository import SECONDS_PER_DAY, ActivityDay, ActivityRepository, StoredEvent
from api.activity.schemas import ActivityAppSummary, ActivitySummaryResponse

# Events are written at most every HEARTBEAT_SECS (300s) by the tracker; cap
# inter-event gaps at 2x that so tracker downtime / suspend gaps don't inflate
# totals.
MAX_GAP_SECS = 600
# A break longer than this ends a period of use, e.g. going to bed.
PERIOD_BREAK_SECS = 30 * 60
# Midnight is on a quarter in every timezone, so keeping the first event of each keeps what day it belongs to.
CONSOLIDATION_SLOT_SECS = 15 * 60


class ConsolidationError(Exception):
  """Removing repeated events would have changed the time they add up to."""


class ActiveSegment:
  __slots__ = ("start_ts", "end_ts", "app_class")

  def __init__(self, start_ts: int, end_ts: int, app_class: str | None) -> None:
    self.start_ts = start_ts
    self.end_ts = end_ts
    self.app_class = app_class

  @property
  def duration(self) -> int:
    return self.end_ts - self.start_ts


def _local_day_bounds(ts: int, tz: ZoneInfo | None, tz_offset_mins: int) -> tuple[str, int]:
  """Return (date_str, day_end_ts) for the local calendar day containing `ts`."""
  if tz is not None:
    local = datetime.fromtimestamp(ts, tz=tz)
    day_start = datetime(local.year, local.month, local.day, tzinfo=tz)
    return local.date().isoformat(), int((day_start + timedelta(days=1)).timestamp())

  shifted = datetime.fromtimestamp(ts + tz_offset_mins * 60, tz=UTC)
  day_start_shifted = datetime(shifted.year, shifted.month, shifted.day, tzinfo=UTC)
  day_end_ts = int((day_start_shifted + timedelta(days=1)).timestamp()) - tz_offset_mins * 60
  return shifted.date().isoformat(), day_end_ts


class ActivityService:
  async def summarize(self, repo: ActivityRepository, user_id: UUID, source: str, start_ts: int, end_ts: int) -> ActivitySummaryResponse:
    """Active time on `source` in the window, broken down per app."""
    segments = await self.get_active_segments(repo, user_id, source, start_ts, end_ts)
    return self.summarize_segments(source, await repo.get_sources(user_id), segments)

  def summarize_segments(self, source: str, sources: list[str], segments: list[ActiveSegment]) -> ActivitySummaryResponse:
    totals: dict[str, int] = {}
    total_active = 0
    for seg in segments:
      key = seg.app_class or "(unknown)"
      totals[key] = totals.get(key, 0) + seg.duration
      total_active += seg.duration

    apps = sorted(
      [ActivityAppSummary(app_class=k, active_secs=v, percentage=v / total_active * 100 if total_active > 0 else 0.0) for k, v in totals.items()],
      key=lambda x: -x.active_secs,
    )
    return ActivitySummaryResponse(source=source, sources=sources, total_active_secs=total_active, apps=apps)

  async def get_active_segments(self, repo: ActivityRepository, user_id: UUID, source: str, start_ts: int, end_ts: int) -> list[ActiveSegment]:
    """Active-time segments within [start_ts, end_ts), clipped to the window.

    Seeds the timeline with the last event before start_ts so a session that
    began before the window (e.g. one spanning midnight) is credited for the
    portion of it that falls inside the window, instead of being silently
    dropped.
    """
    events = await repo.get_events_in_range(user_id, start_ts, end_ts, source)
    leading = await repo.get_last_event_before(user_id, start_ts, source)
    timeline = ([leading] if leading is not None else []) + events

    tail_ts = min(int(time.time()), end_ts)

    segments: list[ActiveSegment] = []
    for i, event in enumerate(timeline):
      if event.state != "active":
        continue
      nxt_ts = timeline[i + 1].ts if i + 1 < len(timeline) else tail_ts
      seg_start = max(event.ts, start_ts)
      seg_end = min(event.ts + MAX_GAP_SECS, nxt_ts, end_ts)
      if seg_end > seg_start:
        segments.append(ActiveSegment(seg_start, seg_end, event.app_class))
    return segments

  def active_periods(self, segments: list[ActiveSegment]) -> list[tuple[int, int]]:
    """Stretches of use as (start_ts, end_ts): segments in time order, joined unless a break is over PERIOD_BREAK_SECS."""
    periods: list[tuple[int, int]] = []
    for seg in segments:
      if periods and seg.start_ts - periods[-1][1] <= PERIOD_BREAK_SECS:
        periods[-1] = (periods[-1][0], max(periods[-1][1], seg.end_ts))
      else:
        periods.append((seg.start_ts, seg.end_ts))
    return periods

  def split_by_local_day(self, segment: ActiveSegment, tz: ZoneInfo | None, tz_offset_mins: int) -> list[tuple[str, int]]:
    """Split a segment into (date, seconds) pairs at local-midnight boundaries.

    A segment is at most MAX_GAP_SECS long, so it can only ever straddle a
    single day boundary, but the loop handles the general case.
    """
    out: list[tuple[str, int]] = []
    cur = segment.start_ts
    while cur < segment.end_ts:
      date_str, day_end_ts = _local_day_bounds(cur, tz, tz_offset_mins)
      boundary = min(day_end_ts, segment.end_ts)
      out.append((date_str, boundary - cur))
      cur = boundary
    return out

  async def consolidate_day(self, repo: ActivityRepository, day: ActivityDay, before_ts: int) -> int:
    """Removes the day's events before `before_ts` that only repeat the one before. Raises, for the caller to roll back,
    if the time per app isn't the same afterwards. Returns how many were removed."""
    used_before = await self._used(repo, day)
    removed = await repo.delete_events(self.repeated_events(await repo.get_stored_day(day), before_ts))
    if await self._used(repo, day) != used_before:
      raise ConsolidationError
    return removed

  def repeated_events(self, events: list[StoredEvent], before_ts: int) -> list[UUID]:
    """The events that can go without a second changing: the last one kept says the same and lasts until the next."""
    repeated: list[UUID] = []
    kept: StoredEvent | None = None
    for previous, event, following in zip(events, events[1:], events[2:], strict=False):
      kept = kept or previous
      if (
        event.ts < before_ts
        and event.repeats(kept)
        and previous.ts < event.ts < following.ts
        and previous.ts // CONSOLIDATION_SLOT_SECS == event.ts // CONSOLIDATION_SLOT_SECS
        and (event.state == "idle" or following.ts - kept.ts <= MAX_GAP_SECS)
      ):
        repeated.append(event.id)
      else:
        kept = event
    return repeated

  async def _used(self, repo: ActivityRepository, day: ActivityDay) -> tuple[list[tuple[int, int, str | None]], set[int]]:
    """When each app was used around the day, however many events say so, and the quarters where use starts."""
    start_ts = day.day * SECONDS_PER_DAY - MAX_GAP_SECS
    segments = await self.get_active_segments(repo, day.user_id, day.source, start_ts, start_ts + SECONDS_PER_DAY + 2 * MAX_GAP_SECS)
    used: list[tuple[int, int, str | None]] = []
    for segment in segments:
      if used and used[-1][1:] == (segment.start_ts, segment.app_class):
        used[-1] = (used[-1][0], segment.end_ts, segment.app_class)
      else:
        used.append((segment.start_ts, segment.end_ts, segment.app_class))
    return used, {segment.start_ts // CONSOLIDATION_SLOT_SECS for segment in segments}
