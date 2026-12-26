from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from api.models.activity_event import ActivityEvent
from api.models.gym import GymExercise, GymTopSet
from api.models.healthkit_daily_metric import HealthKitDailyMetric
from api.models.healthkit_sleep_sample import HealthKitSleepSample
from api.models.healthkit_workout import HealthKitWorkout
from api.tests.fixtures.database import SaveFixture
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error


class TestHealth:
  @pytest.mark.asyncio
  async def test_sleep_is_bucketed_by_wake_date(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    # 23:00 Oct 3 to 07:00 Oct 4, Stockholm (UTC+2).
    await save_owned(
      HealthKitSleepSample(
        healthkit_uuid=uuid4(),
        sleep_value=3,
        sleep_value_name="asleepCore",
        start_date=datetime(2026, 10, 3, 21, tzinfo=UTC),
        end_date=datetime(2026, 10, 4, 5, tzinfo=UTC),
        source_name="Apple Watch",
        source_bundle_id="com.apple.health",
      )
    )

    sleep = await mcp_call(connect, "get_sleep", {"start": "2026-10-04", "end": "2026-10-04", "timezone": "Europe/Stockholm"})
    assert [(n["date"], n["asleep_secs"]) for n in sleep["nights"]] == [("2026-10-04", 8 * 3600)]
    assert sleep["total_asleep_secs"] == 8 * 3600
    assert (await mcp_call(connect, "get_sleep", {"start": "2026-10-03", "end": "2026-10-03", "timezone": "Europe/Stockholm"}))["nights"] == []
    other = await mcp_call(connect, "get_sleep", {"start": "2026-10-04", "end": "2026-10-04", "timezone": "Europe/Stockholm"}, token="token-b")
    assert other == {"nights": [], "total_asleep_secs": 0, "stages": []}

  @pytest.mark.asyncio
  async def test_workouts(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    start = datetime(2026, 10, 4, 7, tzinfo=UTC)
    await save_owned(
      HealthKitWorkout(
        healthkit_uuid=uuid4(),
        workout_activity_type=37,
        workout_activity_type_name="running",
        start_date=start,
        end_date=start + timedelta(minutes=30),
        duration=1800.0,
        total_distance=5000.0,
        source_name="Apple Watch",
        source_bundle_id="com.apple.health",
      )
    )

    workouts = (await mcp_call(connect, "list_workouts"))["workouts"]
    assert [(w["type"], w["duration_secs"], w["distance_m"]) for w in workouts] == [("running", 1800.0, 5000.0)]
    assert (await mcp_call(connect, "list_workouts", token="token-b"))["workouts"] == []


class TestListWorkouts:
  @pytest.mark.asyncio
  async def test_a_cut_list_says_how_many_there_are(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    for day in (1, 2, 3):
      start = datetime(2026, 10, day, 7, tzinfo=UTC)
      await save_owned(
        HealthKitWorkout(
          healthkit_uuid=uuid4(),
          workout_activity_type=37,
          workout_activity_type_name="running",
          start_date=start,
          end_date=start + timedelta(minutes=30),
          duration=1800.0,
          source_name="Apple Watch",
          source_bundle_id="com.apple.health",
        )
      )

    found = await mcp_call(connect, "list_workouts", {"limit": 1})

    assert found["total_count"] == 3
    assert [w["start"][:10] for w in found["workouts"]] == ["2026-10-03"]

  @pytest.mark.asyncio
  async def test_days_in_reverse_are_refused_rather_than_finding_nothing(self, connect: ConnectFixture) -> None:
    message = await mcp_call_error(connect, "list_workouts", {"start": "2026-10-10", "end": "2026-10-01", "timezone": "Europe/Stockholm"})
    assert "end day must not be before the start day" in message


class TestDailyHealth:
  @pytest.mark.asyncio
  async def test_days_in_range_oldest_first_and_only_the_users_own(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    for day, steps, rhr in [(date(2026, 10, 3), 4000, 58.0), (date(2026, 10, 4), 9000, 55.0), (date(2026, 10, 5), 12000, None)]:
      await save_owned(HealthKitDailyMetric(date=day, steps=steps, resting_heart_rate=rhr, exercise_minutes=30.0))

    health = await mcp_call(connect, "get_daily_health", {"start": "2026-10-04", "end": "2026-10-05", "timezone": "Europe/Stockholm"})

    assert [(d["date"], d["steps"], d["resting_heart_rate"]) for d in health["days"]] == [("2026-10-04", 9000, 55.0), ("2026-10-05", 12000, None)]
    other = await mcp_call(connect, "get_daily_health", {"start": "2026-10-01", "end": "2026-10-31", "timezone": "Europe/Stockholm"}, token="token-b")
    assert other == {"days": []}

  @pytest.mark.asyncio
  async def test_a_range_longer_than_three_months_is_refused(self, connect: ConnectFixture) -> None:
    message = await mcp_call_error(connect, "get_daily_health", {"start": "2026-01-01", "end": "2026-06-30", "timezone": "Europe/Stockholm"})
    assert "at most 92 days" in message


class TestGymLog:
  @pytest.mark.asyncio
  async def test_lifts_per_day_newest_first_with_the_weight_before(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    bench = GymExercise(name="Bänkpress", muscles=["chest", "triceps"])
    squat = GymExercise(name="Knäböj", muscles=["quads"])
    await save_owned(bench)
    await save_owned(squat)
    for exercise, day, kg in [
      (bench, date(2026, 9, 20), "75"),
      (bench, date(2026, 10, 1), "80"),
      (bench, date(2026, 10, 8), "82.5"),
      (squat, date(2026, 10, 8), "100"),
      (bench, date(2026, 10, 20), "85"),
    ]:
      await save_owned(GymTopSet(exercise_id=exercise.id, performed_on=day, weight_kg=Decimal(kg)))

    window = await mcp_call(connect, "get_gym_log", {"start": "2026-10-05", "end": "2026-10-15", "timezone": "Europe/Stockholm"})
    assert window == {
      "days": [
        {
          "date": "2026-10-08",
          "sets": [
            {"exercise": "Bänkpress", "muscles": ["chest", "triceps"], "weight_kg": 82.5, "previous_kg": 80.0},
            {"exercise": "Knäböj", "muscles": ["quads"], "weight_kg": 100.0, "previous_kg": None},
          ],
        }
      ]
    }

    month = await mcp_call(connect, "get_gym_log", {"start": "2026-10-01", "end": "2026-10-31", "timezone": "Europe/Stockholm"})
    assert [d["date"] for d in month["days"]] == ["2026-10-20", "2026-10-08", "2026-10-01"]
    assert [(s["weight_kg"], s["previous_kg"]) for s in month["days"][0]["sets"]] == [(85.0, 82.5)]
    assert [(s["weight_kg"], s["previous_kg"]) for s in month["days"][2]["sets"]] == [(80.0, 75.0)]

    other = await mcp_call(connect, "get_gym_log", {"start": "2026-10-01", "end": "2026-10-31", "timezone": "Europe/Stockholm"}, token="token-b")
    assert other == {"days": []}


class TestComputerActivity:
  @pytest.mark.asyncio
  async def test_defaults_to_most_recent_source(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    start = int(datetime(2026, 10, 4, 8, tzinfo=UTC).timestamp())
    for i in range(3):
      await save_owned(ActivityEvent(local_id=i, ts=start + i * 60, state="active", app_class="kitty", title=None, workspace=None, source="laptop"))

    summary = await mcp_call(connect, "get_computer_activity", {"start": "2026-10-04", "end": "2026-10-04", "timezone": "UTC"})
    assert summary["source"] == "laptop"
    assert summary["apps"][0]["app_class"] == "kitty"
    assert summary["total_active_secs"] > 0

    args = {"start": "2026-10-04", "end": "2026-10-04", "timezone": "UTC"}
    assert await mcp_call_error(connect, "get_computer_activity", args, token="token-b") == "No computer activity has been recorded."
    theirs = await mcp_call(connect, "get_computer_activity", {**args, "source": "laptop"}, token="token-b")
    assert (theirs["total_active_secs"], theirs["apps"], theirs["sources"]) == (0, [], [])

  @pytest.mark.asyncio
  async def test_periods_of_use_split_on_long_breaks_and_run_past_midnight(self, connect: ConnectFixture, save_owned: SaveFixture) -> None:
    def at(day: int, hour: int, minute: int) -> int:
      return int(datetime(2026, 10, day, hour, minute, tzinfo=UTC).timestamp())

    # Each event counts for up to 10 minutes: 20:00–20:30, a 40 min break, 21:10–22:30 (a 15 min gap inside), then 00:00–00:10.
    times = [at(4, 20, m) for m in range(0, 21, 5)] + [at(4, 21, m) for m in range(10, 60, 5)] + [at(4, 22, 20), at(5, 0, 0), at(5, 0, 5)]
    for i, ts in enumerate(times):
      await save_owned(ActivityEvent(local_id=i, ts=ts, state="active", app_class="kitty", title=None, workspace=None, source="laptop"))
    await save_owned(ActivityEvent(local_id=len(times), ts=at(5, 0, 10), state="idle", app_class=None, title=None, workspace=None, source="laptop"))

    summary = await mcp_call(connect, "get_computer_activity", {"start": "2026-10-04", "end": "2026-10-05", "timezone": "UTC"})

    assert [(p["start"], p["end"]) for p in summary["periods"]] == [
      ("2026-10-04T20:00:00Z", "2026-10-04T20:30:00Z"),
      ("2026-10-04T21:10:00Z", "2026-10-04T22:30:00Z"),
      ("2026-10-05T00:00:00Z", "2026-10-05T00:10:00Z"),
    ]

  @pytest.mark.asyncio
  async def test_no_activity_is_a_tool_error(self, connect: ConnectFixture) -> None:
    args = {"start": "2026-10-04", "end": "2026-10-04", "timezone": "UTC"}
    assert await mcp_call_error(connect, "get_computer_activity", args) == "No computer activity has been recorded."
