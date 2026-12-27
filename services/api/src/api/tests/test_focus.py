from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from api.mcp import dates
from api.mcp.dates import waking_day_for
from api.models.user import User
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient


@pytest.fixture
def today(user: User) -> date:
  return waking_day_for(user)


async def choose(connect: ConnectFixture, **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "set_focus", {"title": "Call the dentist", "why": "They close at three", **more})


async def shown(client: AsyncClient, day: date) -> dict[str, Any] | None:
  return (await client.get("/v1/focus", params={"day": day.isoformat()})).json()["focus"]


async def say(client: AsyncClient, focus: dict[str, Any], **body: Any) -> dict[str, Any]:
  response = await client.patch(f"/v1/focus/{focus['id']}", json=body)
  assert response.status_code == 200, response.text
  return response.json()


async def add_task(client: AsyncClient, due: date | None) -> str:
  return (await client.post("/v1/tasks", json={"title": "Dentist", "due_date": due and due.isoformat()})).json()["id"]


async def due(client: AsyncClient, task: str) -> str | None:
  day = (await client.get(f"/v1/tasks/{task}")).json()["due_date"]
  return day and day[:10]


class TestWhereItIsDone:
  @pytest.mark.asyncio
  @pytest.mark.parametrize("url", ["tel:+4621000000", "https://example.com/book"])
  async def test_a_page_or_a_number(self, connect: ConnectFixture, client: AsyncClient, today: date, url: str) -> None:
    await choose(connect, url=url)
    assert (await shown(client, today) or {})["url"] == url

  @pytest.mark.asyncio
  @pytest.mark.parametrize("url", ["http://example.com", "javascript:alert(1)", "tel:1;ext=2", "https://bank.com@evil.example", "sms:123"])
  async def test_nothing_else(self, connect: ConnectFixture, url: str) -> None:
    assert "url" in await mcp_call_error(connect, "set_focus", {"title": "Pay", "why": "Due", "url": url})


class TestWritingIt:
  @pytest.mark.asyncio
  async def test_what_was_written_finishes_it_and_comes_back(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    focus = await choose(connect, asks="What do you want from next year?")

    done = await say(client, focus, state="done", answer=" More time outside ")

    assert (done["state"], done["done"], done["answer"]) == ("done", True, "More time outside")
    [day] = (await mcp_call(connect, "get_focus", {"days": 1}))["days"]
    assert (day["asks"], day["answer"]) == ("What do you want from next year?", "More time outside")

  @pytest.mark.asyncio
  async def test_taking_it_back_keeps_the_words_but_another_focus_does_not(self, connect: ConnectFixture, client: AsyncClient) -> None:
    focus = await choose(connect, asks="What?")
    await say(client, focus, state="done", answer="This")

    assert (await say(client, focus, state="open"))["answer"] == "This"
    assert (await mcp_call(connect, "set_focus", {"title": "Rest", "why": "Sunday"}))["answer"] is None


class TestHowItWent:
  @pytest.mark.asyncio
  async def test_moved_goes_first_tomorrow_with_its_task_and_can_be_taken_back(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    tomorrow = today + timedelta(days=1)
    task = await add_task(client, today)
    focus = await choose(connect, task_id=task, url="tel:123456")

    for _ in range(2):
      moved = await say(client, focus, state="moved")
    assert (moved["state"], moved["done"]) == ("moved", False)
    assert await due(client, task) == tomorrow.isoformat()
    copy = await shown(client, tomorrow)
    assert copy is not None
    assert (copy["title"], copy["state"], copy["task_id"], copy["url"]) == ("Call the dentist", "open", task, "tel:123456")

    assert (await say(client, focus, state="open"))["state"] == "open"
    assert await due(client, task) == today.isoformat()
    assert await shown(client, tomorrow) is None

  @pytest.mark.asyncio
  async def test_moved_leaves_what_is_already_planned(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    tomorrow, later = today + timedelta(days=1), today + timedelta(days=5)
    task = await add_task(client, later)
    focus = await choose(connect, task_id=task)
    await mcp_call(connect, "set_focus", {"title": "Rest", "why": "Sunday", "day": tomorrow.isoformat()})

    await say(client, focus, state="moved")
    assert await due(client, task) == later.isoformat()
    await say(client, focus, state="open")

    assert await due(client, task) == later.isoformat()
    assert (await shown(client, tomorrow) or {})["title"] == "Rest"

  @pytest.mark.asyncio
  async def test_let_go_leaves_the_task(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    task = await add_task(client, today)
    focus = await choose(connect, task_id=task)

    assert (await say(client, focus, state="dropped"))["state"] == "dropped"

    assert await due(client, task) == today.isoformat()
    assert (await client.get(f"/v1/tasks/{task}")).json()["status"] == "todo"
    assert await shown(client, today + timedelta(days=1)) is None

  @pytest.mark.asyncio
  async def test_choosing_something_else_starts_over(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await say(client, await choose(connect), state="dropped")
    assert (await choose(connect))["state"] == "dropped"
    assert (await mcp_call(connect, "set_focus", {"title": "Rest", "why": "Sunday"}))["state"] == "open"

  @pytest.mark.asyncio
  @pytest.mark.parametrize("body", [{}, {"done": True, "state": "done"}, {"state": "moved", "answer": "x"}, {"state": "gone"}])
  async def test_says_one_thing(self, connect: ConnectFixture, client: AsyncClient, body: dict[str, Any]) -> None:
    focus = await choose(connect)
    assert (await client.patch(f"/v1/focus/{focus['id']}", json=body)).status_code == 422


class TestTheDay:
  @pytest.mark.parametrize(("hour", "day"), [(4, 27), (5, 28)])
  def test_turns_over_at_five_where_the_user_is(self, monkeypatch: pytest.MonkeyPatch, hour: int, day: int) -> None:
    class Clock(datetime):
      @classmethod
      def now(cls, tz: Any = None) -> datetime:
        return datetime(2026, 12, 28, hour - 1, 30, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(dates, "datetime", Clock)
    assert waking_day_for(User(timezone="Europe/Stockholm")) == date(2026, 12, day)
