from datetime import date, timedelta
from typing import Any
from uuid import uuid4

import pytest
from api.mcp.dates import waking_day_for
from api.models.user import User
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient

BILL = {"title": "Pay the phone bill, 299 kr", "why": "A late fee from Friday"}


@pytest.fixture
def today(user: User) -> date:
  return waking_day_for(user)


async def leave(connect: ConnectFixture, *items: dict[str, Any], **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "leave_briefing", {"items": list(items), **more})


async def briefing(client: AsyncClient, day: date) -> dict[str, Any] | None:
  response = await client.get("/v1/briefing", params={"day": day.isoformat()})
  assert response.status_code == 200, response.text
  return response.json()["briefing"]


async def items(client: AsyncClient, day: date) -> list[dict[str, Any]]:
  shown = await briefing(client, day)
  assert shown is not None
  return shown["items"]


async def click(client: AsyncClient, left: dict[str, Any], state: str, item: int = 0) -> int:
  return (await client.patch(f"/v1/briefing/{left['id']}/items/{left['items'][item]['id']}", json={"state": state})).status_code


async def add_task(client: AsyncClient, due: date | None = None, title: str = "Phone bill") -> str:
  response = await client.post("/v1/tasks", json={"title": title, "due_date": due.isoformat() if due else None})
  assert response.status_code in (200, 201), response.text
  return response.json()["id"]


async def read_task(client: AsyncClient, task_id: str) -> tuple[str, str | None]:
  task = (await client.get(f"/v1/tasks/{task_id}")).json()
  return task["status"], task["due_date"] and task["due_date"][:10]


class TestBriefing:
  @pytest.mark.asyncio
  async def test_stands_on_its_day_only(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    assert await briefing(client, today) is None
    await leave(connect, {**BILL, "url": "https://example.com/pay"}, closing=" The rest is looked after. ")

    shown = await briefing(client, today)

    assert shown is not None
    assert shown["closing"] == "The rest is looked after."
    [item] = shown["items"]
    assert (item["title"], item["why"], item["url"], item["moves_task"]) == (BILL["title"], BILL["why"], "https://example.com/pay", False)
    assert await briefing(client, today + timedelta(days=1)) is None

  @pytest.mark.asyncio
  async def test_done_ticks_off_the_task_and_can_be_taken_back(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    task = await add_task(client, today)
    left = await leave(connect, {**BILL, "task_id": task})

    assert await click(client, left, "done") == 204
    assert await read_task(client, task) == ("done", today.isoformat())
    assert await items(client, today) == []
    assert await click(client, left, "later") == 409

    assert await click(client, left, "open") == 204
    assert await read_task(client, task) == ("todo", today.isoformat())
    assert len(await items(client, today)) == 1
    assert await click(client, left, "open") == 409

  @pytest.mark.asyncio
  @pytest.mark.parametrize(("due_in", "moved_to"), [(-3, 1), (0, 1), (4, 4), (None, None)])
  async def test_later_moves_only_a_task_that_is_due(
    self, connect: ConnectFixture, client: AsyncClient, today: date, due_in: int | None, moved_to: int | None
  ) -> None:
    def day(ahead: int | None) -> date | None:
      return None if ahead is None else today + timedelta(days=ahead)

    due, moved = day(due_in), day(moved_to)
    task = await add_task(client, due)
    left = await leave(connect, {**BILL, "task_id": task})
    assert [item["moves_task"] for item in await items(client, today)] == [due != moved]

    assert await click(client, left, "later") == 204
    assert await read_task(client, task) == ("todo", moved.isoformat() if moved else None)
    assert await items(client, today) == []

    assert await click(client, left, "open") == 204
    assert await read_task(client, task) == ("todo", due.isoformat() if due else None)
    assert len(await items(client, today)) == 1

  @pytest.mark.asyncio
  async def test_what_was_dealt_with_elsewhere_drops_off(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    moved, finished, ahead = await add_task(client, today), await add_task(client, today), await add_task(client, today + timedelta(days=3))
    await leave(connect, *({**BILL, "title": name, "task_id": task} for name, task in (("moved", moved), ("finished", finished), ("ahead", ahead))))
    assert len(await items(client, today)) == 3

    await client.patch(f"/v1/tasks/{moved}", json={"due_date": (today + timedelta(days=2)).isoformat()})
    await client.post(f"/v1/tasks/{finished}/complete")

    assert [item["title"] for item in await items(client, today)] == ["ahead"]

  @pytest.mark.asyncio
  async def test_the_one_thing_is_not_said_twice(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    task = await add_task(client, today)
    await leave(connect, {**BILL, "task_id": task}, {**BILL, "title": "Another"})
    await mcp_call(connect, "set_focus", {"title": "Pay the bill", "why": "It is due", "task_id": task})
    assert [item["title"] for item in await items(client, today)] == ["Another"]

  @pytest.mark.asyncio
  async def test_left_again_keeps_the_clicks(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    first = await leave(connect, BILL, {**BILL, "title": "Gone"}, closing="Old")
    assert await click(client, first, "done") == 204

    again = await leave(connect, {**BILL, "why": "Said another way"}, {**BILL, "title": "New"})

    assert again["id"] == first["id"]
    assert [item["title"] for item in again["items"]] == ["New"]
    assert again["closing"] is None
    [day] = (await mcp_call(connect, "get_briefing"))["days"]
    assert [(item["title"], item["state"]) for item in day["items"]] == [(BILL["title"], "done"), ("New", "open")]
    assert await click(client, first, "done", item=1) == 404

  @pytest.mark.asyncio
  async def test_says_afterwards_what_was_clicked_and_closed(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    task = await add_task(client, today)
    left = await leave(connect, {**BILL, "task_id": task}, {**BILL, "title": "Later"})
    await click(client, left, "later", item=1)
    await client.post(f"/v1/tasks/{task}/complete")

    [day] = (await mcp_call(connect, "get_briefing"))["days"]

    assert [(item["state"], item["task_closed"]) for item in day["items"]] == [("open", True), ("later", False)]

  @pytest.mark.asyncio
  @pytest.mark.parametrize("url", ["http://example.com", "javascript:alert(1)", "https://bank.example@evil.example/x", "https://"])
  async def test_takes_only_plain_https_links(self, connect: ConnectFixture, client: AsyncClient, today: date, url: str) -> None:
    await mcp_call_error(connect, "leave_briefing", {"items": [{**BILL, "url": url}]})
    assert await briefing(client, today) is None

  @pytest.mark.asyncio
  async def test_refuses_too_many_the_same_twice_and_what_is_closed(self, connect: ConnectFixture, client: AsyncClient, today: date) -> None:
    task = await add_task(client)
    await client.post(f"/v1/tasks/{task}/complete")
    assert "already closed" in await mcp_call_error(connect, "leave_briefing", {"items": [{**BILL, "task_id": task}]})
    assert "No task" in await mcp_call_error(connect, "leave_briefing", {"items": [{**BILL, "task_id": str(uuid4())}]})
    assert "twice" in await mcp_call_error(connect, "leave_briefing", {"items": [BILL, BILL]})
    await mcp_call_error(connect, "leave_briefing", {"items": [{**BILL, "title": str(n)} for n in range(4)]})
    assert await briefing(client, today) is None

  @pytest.mark.asyncio
  async def test_is_out_of_reach_for_others(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient, today: date) -> None:
    left = await leave(connect, BILL)
    assert await briefing(other_client, today) is None
    assert await click(other_client, left, "done") == 404
    assert len(await items(client, today)) == 1
