import random
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from api.activity.repository import ActivityRepository
from api.activity.service import MAX_GAP_SECS, PERIOD_BREAK_SECS, ActivityService
from api.models.activity_event import ActivityEvent
from api.models.user import User
from api.tests.fixtures.database import SaveFixture
from httpx import AsyncClient
from pytest_mock import MockerFixture
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

# Day window: 2024-01-15 00:00:00 UTC → 2024-01-16 00:00:00 UTC
DAY_START = 1705276800  # 2024-01-15 00:00:00 UTC
DAY_END = DAY_START + 86400
SOURCE = "test-machine"


def _ev(local_id: int, ts: int, state: str = "active", app_class: str | None = "kitty") -> ActivityEvent:
  return ActivityEvent(
    local_id=local_id,
    ts=ts,
    state=state,
    app_class=app_class,
    title=None,
    workspace=None,
    source=SOURCE,
  )


class TestIntradayActivity:
  @pytest.mark.asyncio
  async def test_empty_day(self, client: AsyncClient) -> None:
    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["bucket_mins"] == 15
    assert data["total_buckets"] == 96
    assert data["buckets"] == []

  @pytest.mark.asyncio
  async def test_single_active_event(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    # Event at 09:00, next event at 09:05 (300 s gap → capped at 300 s)
    await save_owned(_ev(1, DAY_START + 9 * 3600))
    await save_owned(_ev(2, DAY_START + 9 * 3600 + 300, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    data = resp.json()
    # 09:00 is bucket index 36 (9 * 60 / 15 = 36)
    assert len(data["buckets"]) == 1
    assert data["buckets"][0]["bucket"] == 36
    assert data["buckets"][0]["active_secs"] == 300

  @pytest.mark.asyncio
  async def test_idle_event_excluded(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    await save_owned(_ev(10, DAY_START + 3600, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    assert resp.json()["buckets"] == []

  @pytest.mark.asyncio
  async def test_gap_capped_at_600s(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    # Active at 12:00, next event 30 min later — gap capped at 600 s
    await save_owned(_ev(20, DAY_START + 12 * 3600))
    await save_owned(_ev(21, DAY_START + 12 * 3600 + 1800, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    buckets = {b["bucket"]: b["active_secs"] for b in resp.json()["buckets"]}
    # 12:00 → bucket 48; active_secs capped at 600
    assert buckets.get(48) == 600

  @pytest.mark.asyncio
  async def test_custom_bucket_mins(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    await save_owned(_ev(30, DAY_START + 3600))  # 01:00
    await save_owned(_ev(31, DAY_START + 3600 + 300, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE, "bucket_mins": 60},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["bucket_mins"] == 60
    assert data["total_buckets"] == 24
    # 01:00 → bucket 1
    assert data["buckets"][0]["bucket"] == 1

  @pytest.mark.asyncio
  async def test_splits_segment_across_bucket_boundary(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    # Active 10:10 → 10:20, across the 10:15 boundary of 15-minute buckets.
    await save_owned(_ev(35, DAY_START + 10 * 3600 + 600))
    await save_owned(_ev(36, DAY_START + 10 * 3600 + 1200, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    buckets = {b["bucket"]: b["active_secs"] for b in resp.json()["buckets"]}
    assert buckets == {40: 300, 41: 300}

  @pytest.mark.asyncio
  async def test_bucket_never_exceeds_its_length(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    await save_owned(_ev(37, DAY_START + 3600))
    await save_owned(_ev(38, DAY_START + 3600 + 300, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE, "bucket_mins": 1},
    )
    assert resp.status_code == 200
    buckets = {b["bucket"]: b["active_secs"] for b in resp.json()["buckets"]}
    assert buckets == {60 + i: 60 for i in range(5)}

  @pytest.mark.asyncio
  async def test_credits_session_carried_over_from_before_window(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    # Active session starts 2 min before the window and continues 3 min into it.
    await save_owned(_ev(40, DAY_START - 120))
    await save_owned(_ev(41, DAY_START + 180, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    buckets = {b["bucket"]: b["active_secs"] for b in resp.json()["buckets"]}
    # Only the portion inside the window (00:00 → 00:03) is credited, to bucket 0.
    assert buckets.get(0) == 180

  @pytest.mark.asyncio
  async def test_leading_event_before_start_of_data_has_no_effect(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    # Leading event is stale (gap to window start exceeds the 600 s cap) — no time bleeds in.
    await save_owned(_ev(50, DAY_START - 3600))
    await save_owned(_ev(51, DAY_START + 300))
    await save_owned(_ev(52, DAY_START + 600, state="idle"))

    resp = await client.get(
      "/v1/activity/intraday",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    buckets = {b["bucket"]: b["active_secs"] for b in resp.json()["buckets"]}
    # Only event 51's own segment counts (DAY_START+300 → DAY_START+600); the
    # stale leading event contributes nothing.
    assert buckets.get(0) == 300


class TestActivitySummary:
  @pytest.mark.asyncio
  async def test_totals_active_time(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    await save_owned(_ev(1, DAY_START + 3600, app_class="kitty"))
    await save_owned(_ev(2, DAY_START + 3600 + 300, app_class="firefox"))
    await save_owned(_ev(3, DAY_START + 3600 + 600, state="idle"))

    resp = await client.get(
      "/v1/activity/summary",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["total_active_secs"] == 600
    apps = {a["app_class"]: a["active_secs"] for a in data["apps"]}
    assert apps == {"kitty": 300, "firefox": 300}

  @pytest.mark.asyncio
  async def test_credits_session_carried_over_from_before_window(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    await save_owned(_ev(10, DAY_START - 120))
    await save_owned(_ev(11, DAY_START + 180, state="idle"))

    resp = await client.get(
      "/v1/activity/summary",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE},
    )
    assert resp.status_code == 200
    assert resp.json()["total_active_secs"] == 180


class TestDailyActivity:
  @pytest.mark.asyncio
  async def test_splits_session_across_midnight(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    # Active from 23:58 to 00:03 the next day — should split 2 min / 3 min across the boundary.
    await save_owned(_ev(1, DAY_START + 23 * 3600 + 58 * 60))
    await save_owned(_ev(2, DAY_START + 24 * 3600 + 3 * 60, state="idle"))

    resp = await client.get(
      "/v1/activity/daily",
      params={"start_ts": DAY_START, "end_ts": DAY_END + 86400, "source": SOURCE, "tz_name": "UTC"},
    )
    assert resp.status_code == 200
    days = {d["date"]: d["active_secs"] for d in resp.json()["days"]}
    assert days["2024-01-15"] == 120
    assert days["2024-01-16"] == 180

  @pytest.mark.asyncio
  async def test_credits_session_carried_over_from_before_range(self, client: AsyncClient, save_owned: SaveFixture) -> None:
    await save_owned(_ev(10, DAY_START - 120))
    await save_owned(_ev(11, DAY_START + 180, state="idle"))

    resp = await client.get(
      "/v1/activity/daily",
      params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE, "tz_name": "UTC"},
    )
    assert resp.status_code == 200
    days = {d["date"]: d["active_secs"] for d in resp.json()["days"]}
    assert days["2024-01-15"] == 180


class TestForgetTitles:
  @pytest.mark.asyncio
  async def test_blanks_only_titles_before_the_cutoff(self, session: AsyncSession, save_owned: SaveFixture) -> None:
    old = _ev(1, DAY_START - 1)
    old.title = "Re: salary review - Inbox"
    kept = _ev(2, DAY_START)
    kept.title = "bessel - nvim"
    await save_owned(old)
    await save_owned(kept)
    await save_owned(_ev(3, DAY_START - 2))

    cleared = await ActivityRepository.from_session(session).forget_titles_before(DAY_START)

    assert cleared == 1
    rows = {e.local_id: e for e in (await session.execute(select(ActivityEvent))).scalars()}
    assert rows[1].title is None
    assert rows[1].app_class == "kitty"
    assert rows[1].ts == DAY_START - 1
    assert rows[2].title == "bessel - nvim"


class TestActivePeriods:
  @pytest.mark.asyncio
  async def test_the_database_adds_up_the_same_periods_and_days_as_the_segments(
    self, session: AsyncSession, save_owned: SaveFixture, user: User, mocker: MockerFixture
  ) -> None:
    """Two computers, with events before the window, after now, idle stretches and breaks of every length."""
    rng = random.Random(7)
    start, end = 1_790_000_000, 1_790_000_000 + 3 * 86_400
    now = end - 40_000
    local_id = 0
    for source, state_weights in (("laptop", (3, 1)), ("desktop", (1, 1))):
      ts = start - 5_000
      local_id += 1
      await save_owned(ActivityEvent(ts=start - 1, state="active", app_class="App", source=source, local_id=local_id))
      while ts < end + 5_000:
        local_id += 1
        state = rng.choices(("active", "idle"), state_weights)[0]
        await save_owned(ActivityEvent(ts=ts, state=state, app_class="App", source=source, local_id=local_id))
        ts += rng.choice((1, 40, 300, 599, 600, 601, 1_800, 2_399, 2_400, 2_401, 9_000))

    repo, service, tz = ActivityRepository.from_session(session), ActivityService(), ZoneInfo("Europe/Stockholm")
    sources = await repo.get_sources(user.id)
    mocker.patch("api.activity.service.time.time", return_value=now)
    segments = [segment for source in sources for segment in await service.get_active_segments(repo, user.id, source, start, end)]
    segments.sort(key=lambda segment: segment.start_ts)
    window = {"tail_ts": now, "max_gap": MAX_GAP_SECS}

    periods = await repo.get_active_periods(user.id, sources, start, end, period_break=PERIOD_BREAK_SECS, **window)

    assert len(periods) > 10
    assert periods == service.active_periods(segments)
    days = await repo.get_active_days(user.id, sources, start, end, tz, **window)
    assert days == {datetime.fromtimestamp(segment.start_ts, tz).date() for segment in segments}

  @pytest.mark.asyncio
  async def test_nothing_recorded_is_no_periods(self, session: AsyncSession, user: User) -> None:
    repo = ActivityRepository.from_session(session)
    assert await repo.get_sources(user.id) == []
    assert await repo.get_active_periods(user.id, [], 0, 100, tail_ts=100, max_gap=600, period_break=1800) == []


class TestSources:
  @pytest.mark.asyncio
  async def test_the_most_recently_used_comes_first_and_only_ones_own(
    self, client: AsyncClient, save_owned: SaveFixture, save_fixture: SaveFixture, other_user: User
  ) -> None:
    for local_id, (source, ts) in enumerate((("a", 100), ("b", 300), ("c", 200), ("a", 150), ("b", 50))):
      await save_owned(ActivityEvent(ts=ts, state="active", source=source, local_id=local_id))
    await save_fixture(ActivityEvent(ts=900, state="active", source="theirs", local_id=1, user_id=other_user.id))

    assert (await client.get("/v1/activity/sources")).json() == {"sources": ["b", "c", "a"]}
