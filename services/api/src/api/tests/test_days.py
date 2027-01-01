from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from api.models.activity_event import ActivityEvent
from api.tests.fixtures.database import SaveFixture
from httpx import AsyncClient

DAY = datetime(2026, 7, 2, tzinfo=UTC)
START = int(DAY.timestamp())


def at(hour: int, minute: int = 0) -> int:
  return START + hour * 3600 + minute * 60


def iso(ts: int) -> str:
  return datetime.fromtimestamp(ts, tz=UTC).isoformat()


async def sleep(client: AsyncClient, start_ts: int, end_ts: int, stage: str = "asleepCore") -> None:
  sample = {
    "healthkit_uuid": str(uuid4()),
    "sleep_value": 3,
    "sleep_value_name": stage,
    "start_date": iso(start_ts),
    "end_date": iso(end_ts),
    "source_name": "Watch",
    "source_bundle_id": "com.apple.health",
  }
  response = await client.post("/v1/healthkit/sleep/sync", json={"samples": [sample], "deleted_uuids": []})
  assert response.status_code == 200, response.text


async def workout(client: AsyncClient, start_ts: int, end_ts: int) -> None:
  body = {
    "healthkit_uuid": str(uuid4()),
    "workout_activity_type": 37,
    "workout_activity_type_name": "running",
    "start_date": iso(start_ts),
    "end_date": iso(end_ts),
    "duration": end_ts - start_ts,
    "source_name": "Watch",
    "source_bundle_id": "com.apple.health",
  }
  response = await client.post("/v1/healthkit/workouts/sync", json={"workouts": [body]})
  assert response.status_code == 200, response.text


async def call(client: AsyncClient, headers: dict[str, str], start_ts: int, text: str, message_id: str | None = None) -> None:
  message = {
    "chat_id": "anna",
    "message_id": message_id or f"call-{uuid4()}",
    "chat_name": "Anna",
    "is_group": False,
    "sender": None,
    "sent_at": iso(start_ts),
    "text": text,
  }
  response = await client.post("/v1/whatsapp/messages", json={"messages": [message]}, headers=headers)
  assert response.status_code == 204, response.text


class Computer:
  """Use of a computer, as the monitor records it: a sign of life every five minutes, then idle."""

  def __init__(self, save: SaveFixture) -> None:
    self.save = save
    self.events = 0

  async def used(self, start_ts: int, end_ts: int, source: str = "desk") -> None:
    for ts in range(start_ts, end_ts, 300):
      await self._event(ts, "active", source)
    await self._event(end_ts, "idle", source)

  async def _event(self, ts: int, state: str, source: str) -> None:
    self.events += 1
    await self.save(ActivityEvent(local_id=self.events, ts=ts, state=state, app_class="editor", title=None, workspace=None, source=source))


@pytest.fixture
def computer(save_owned: SaveFixture) -> Computer:
  return Computer(save_owned)


async def periods(client: AsyncClient, start_ts: int = START, end_ts: int = START + 86400) -> list[tuple[str, int, int]]:
  response = await client.get("/v1/days/periods", params={"start_ts": start_ts, "end_ts": end_ts})
  assert response.status_code == 200, response.text
  return [(p["kind"], p["start_ts"], p["end_ts"]) for p in response.json()["periods"]]


class TestDayPeriods:
  @pytest.mark.asyncio
  async def test_time_nothing_is_known_about_is_left_out(self, client: AsyncClient, computer: Computer) -> None:
    assert await periods(client) == []
    await sleep(client, at(1), at(8))
    await computer.used(at(10), at(11))
    assert await periods(client) == [("sleep", at(1), at(8)), ("computer", at(10), at(11))]

  @pytest.mark.asyncio
  async def test_everything_is_cut_at_the_window(self, client: AsyncClient, computer: Computer, ingest_headers: dict[str, str]) -> None:
    await call(client, ingest_headers, at(0, -30), "[voice call, 1 h 0 min]")
    await sleep(client, at(23), at(30))
    assert await periods(client) == [("call", START, at(0, 30)), ("sleep", at(23), at(24))]

  @pytest.mark.asyncio
  async def test_awake_at_night_is_not_sleep(self, client: AsyncClient) -> None:
    await sleep(client, at(1), at(3))
    await sleep(client, at(3), at(4), stage="awake")
    await sleep(client, at(4), at(8))
    assert await periods(client) == [("sleep", at(1), at(3)), ("sleep", at(4), at(8))]

  @pytest.mark.asyncio
  async def test_one_thing_at_a_time(self, client: AsyncClient, computer: Computer, ingest_headers: dict[str, str]) -> None:
    await computer.used(at(6), at(12))
    await sleep(client, at(5), at(7))
    await call(client, ingest_headers, at(8), "[voice call, 30 min]")
    await workout(client, at(8, 15), at(9))
    assert await periods(client) == [
      ("sleep", at(5), at(7)),
      ("computer", at(7), at(8)),
      ("call", at(8), at(8, 15)),
      ("workout", at(8, 15), at(9)),
      ("computer", at(9), at(12)),
    ]

  @pytest.mark.asyncio
  async def test_two_computers_at_once_are_one_period(self, client: AsyncClient, computer: Computer) -> None:
    await computer.used(at(9), at(10))
    await computer.used(at(9, 30), at(11), source="laptop")
    assert await periods(client) == [("computer", at(9), at(11))]

  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("text", "length"),
    [
      ("[voice call, 9 min]", timedelta(minutes=9)),
      ("[video call, 2 h 5 min]", timedelta(hours=2, minutes=5)),
      ("[group voice call, 45 s]", timedelta(seconds=45)),
    ],
  )
  async def test_a_call_lasts_as_long_as_the_reader_says(self, client: AsyncClient, ingest_headers: dict[str, str], text: str, length: timedelta) -> None:
    await call(client, ingest_headers, at(12), text)
    assert await periods(client) == [("call", at(12), at(12) + int(length.total_seconds()))]

  @pytest.mark.asyncio
  @pytest.mark.parametrize("text", ["[voice call]", "[voice call, answered]", "[voice call, not answered]", "[video call, declined]"])
  async def test_a_call_of_unknown_length_is_not_guessed(self, client: AsyncClient, ingest_headers: dict[str, str], text: str) -> None:
    await call(client, ingest_headers, at(12), text)
    assert await periods(client) == []

  @pytest.mark.asyncio
  async def test_a_message_that_reads_like_a_call_is_none(self, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await call(client, ingest_headers, at(12), "[voice call, 9 min]", message_id="written")
    assert await periods(client) == []

  @pytest.mark.asyncio
  @pytest.mark.parametrize("days", [0, -1, 373])
  async def test_a_window_that_is_backwards_or_over_a_year_is_refused(self, client: AsyncClient, days: int) -> None:
    response = await client.get("/v1/days/periods", params={"start_ts": START, "end_ts": START + days * 86400})
    assert response.status_code == 422
