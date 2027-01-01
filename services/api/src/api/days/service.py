import time
from collections.abc import Iterable
from datetime import UTC, datetime
from uuid import UUID

from api.activity.repository import ActivityRepository
from api.activity.service import MAX_GAP_SECS
from api.days.schemas import DayPeriod, DayPeriodKind
from api.healthkit.repository import HealthKitSleepSampleRepository, HealthKitWorkoutRepository
from api.healthkit.service import ASLEEP_STAGES, healthkit_sleep_service
from api.postgres import AsyncSession
from api.whatsapp.service import WhatsAppService

Interval = tuple[int, int]

# A shorter pause than this doesn't show in a day, and would only make the answer longer.
SHORTEST_BREAK_SECS = 60

# When two things are recorded at once the first wins: a computer left on doesn't mean nobody slept.
PRECEDENCE = (DayPeriodKind.workout, DayPeriodKind.sleep, DayPeriodKind.call, DayPeriodKind.computer)


class DaysService:
  async def periods(self, session: AsyncSession, user_id: UUID, start_ts: int, end_ts: int) -> list[DayPeriod]:
    window = datetime.fromtimestamp(start_ts, tz=UTC), datetime.fromtimestamp(end_ts, tz=UTC)
    activity = ActivityRepository.from_session(session)
    sleep = await healthkit_sleep_service.get_segments(HealthKitSleepSampleRepository.from_session(session), user_id, start_ts, end_ts)
    workouts = await HealthKitWorkoutRepository.from_session(session).list_overlapping(user_id, *window)
    recorded: dict[DayPeriodKind, list[Interval]] = {
      DayPeriodKind.workout: [(int(w.start_date.timestamp()), int(w.end_date.timestamp())) for w in workouts],
      DayPeriodKind.sleep: [(s.start_ts, s.end_ts) for s in sleep if s.stage_name in ASLEEP_STAGES],
      DayPeriodKind.call: [(int(c.start.timestamp()), int(c.end.timestamp())) for c in await WhatsAppService().calls(session, user_id, *window)],
      DayPeriodKind.computer: await activity.get_active_periods(
        user_id,
        await activity.get_sources(user_id),
        start_ts,
        end_ts,
        tail_ts=min(int(time.time()), end_ts),
        max_gap=MAX_GAP_SECS,
        period_break=SHORTEST_BREAK_SECS,
      ),
    }
    taken: list[Interval] = []
    periods: list[DayPeriod] = []
    for kind in PRECEDENCE:
      clipped = _joined((max(start, start_ts), min(end, end_ts)) for start, end in recorded[kind])
      periods += [DayPeriod(start_ts=start, end_ts=end, kind=kind) for start, end in _without(clipped, taken)]
      taken = _joined(taken + clipped)
    return sorted(periods, key=lambda p: p.start_ts)


def _joined(intervals: Iterable[Interval]) -> list[Interval]:
  """In order, as one where less than a break apart."""
  joined: list[Interval] = []
  for start, end in sorted(i for i in intervals if i[1] > i[0]):
    if joined and start - joined[-1][1] < SHORTEST_BREAK_SECS:
      joined[-1] = (joined[-1][0], max(joined[-1][1], end))
    else:
      joined.append((start, end))
  return joined


def _without(intervals: list[Interval], taken: list[Interval]) -> list[Interval]:
  """What is left of `intervals` outside `taken`. Both are in order and don't overlap themselves."""
  left: list[Interval] = []
  first = 0
  for start, end in intervals:
    while first < len(taken) and taken[first][1] <= start:
      first += 1
    for taken_start, taken_end in taken[first:]:
      if taken_start >= end:
        break
      if taken_start > start:
        left.append((start, taken_start))
      start = max(start, taken_end)
    if start < end:
      left.append((start, end))
  return left


days_service = DaysService()
