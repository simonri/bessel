from datetime import timedelta
from typing import Any

import pytest
import pytest_asyncio
from api.common.utils import utc_now
from api.mcp.dates import today_for, waking_day_for
from api.models.task import Task
from api.models.user import User
from api.postgres import AsyncSession
from api.tasks.assignment import assignment_service
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient

WORK = {"title": "Phone plans, compared", "why": "You asked", "next_step": "Switch plan", "result": "Take the **small** one."}


@pytest_asyncio.fixture(autouse=True)
async def at_home(user: User, session: AsyncSession) -> None:
  user.timezone = "Europe/Stockholm"
  await session.flush()


async def add(client: AsyncClient, title: str = "Compare phone plans", **more: Any) -> dict[str, Any]:
  response = await client.post("/v1/tasks", json={"title": title, "assignee": "claude", **more})
  assert response.status_code == 201, response.text
  return response.json()


async def read(client: AsyncClient, task: dict[str, Any]) -> dict[str, Any]:
  return (await client.get(f"/v1/tasks/{task['id']}")).json()


async def change(client: AsyncClient, task: dict[str, Any], **changes: Any) -> dict[str, Any]:
  response = await client.patch(f"/v1/tasks/{task['id']}", json=changes)
  assert response.status_code == 200, response.text
  return response.json()


async def take(connect: ConnectFixture, **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "take_assigned_task", **more)


async def leave(connect: ConnectFixture, task: dict[str, Any], **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "prepare_work", {"work": {**WORK, "task_id": task["id"], **more}})


async def today(client: AsyncClient) -> dict[str, Any]:
  return (await client.get("/v1/prepared")).json()


async def decide(client: AsyncClient, work: dict[str, Any], status: str, note: str | None = None) -> None:
  response = await client.patch(f"/v1/prepared/{work['id']}", json={"status": status, "note": note})
  assert response.status_code == 204, response.text


async def approve(client: AsyncClient, work: dict[str, Any], *, done: bool) -> dict[str, Any]:
  response = await client.post(f"/v1/prepared/{work['id']}/approve", json={"done": done})
  assert response.status_code == 200, response.text
  return response.json()


class TestHandingOut:
  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("typed", "title", "assignee"),
    [
      ("Compare plans @claude", "Compare plans", "claude"),
      ("@Claude compare plans", "compare plans", "claude"),
      ("Mail me@claude.example", "Mail me@claude.example", "me"),
      ("@claude", "@claude", "me"),
    ],
  )
  async def test_claude_named_in_the_title_gets_it(self, client: AsyncClient, typed: str, title: str, assignee: str) -> None:
    task = (await client.post("/v1/tasks", json={"title": typed})).json()
    assert (task["title"], task["assignee"]) == (title, assignee)

  @pytest.mark.asyncio
  async def test_an_assistant_cannot_hand_out_tasks(self, connect: ConnectFixture, client: AsyncClient) -> None:
    added = await mcp_call(connect, "add_tasks", {"tasks": [{"title": "Pay this @claude"}]})
    assert added["created"][0]["assignee"] == "me"
    assert (await take(connect))["task"] is None

  @pytest.mark.asyncio
  async def test_is_out_of_the_users_day(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    day = today_for(user).isoformat()
    task = await add(client, due_date=day)
    overview = await mcp_call(connect, "get_task_overview")
    assert ([t["id"] for t in overview["with_claude"]], overview["due_today"], overview["counts"]["open"]) == ([task["id"]], [], 0)
    assert (await today(client))["waiting_for_claude"] == 1

    await change(client, task, assignee="me")

    overview = await mcp_call(connect, "get_task_overview")
    assert (overview["with_claude"], [t["id"] for t in overview["due_today"]]) == ([], [task["id"]])

  @pytest.mark.asyncio
  async def test_the_days_one_thing_gives_way_when_it_is_handed_over(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    day = today_for(user).isoformat()
    task = await add(client, assignee="me")
    await mcp_call(connect, "set_focus", {"title": "Phone", "why": "It ends", "task_id": task["id"], "day": day})
    assert (await client.get("/v1/focus", params={"day": day})).json()["focus"]
    await change(client, task, assignee="claude")
    assert (await client.get("/v1/focus", params={"day": day})).json()["focus"] is None

  @pytest.mark.asyncio
  async def test_what_costs_to_miss_gives_way_too(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    task = await add(client, assignee="me")
    await mcp_call(connect, "leave_briefing", {"items": [{"title": "Phone", "why": "It ends", "task_id": task["id"]}]})
    params = {"day": waking_day_for(user).isoformat()}
    assert len((await client.get("/v1/briefing", params=params)).json()["briefing"]["items"]) == 1
    await change(client, task, assignee="claude")
    assert (await client.get("/v1/briefing", params=params)).json()["briefing"]["items"] == []

  @pytest.mark.asyncio
  async def test_is_not_counted_as_the_users_overdue(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    late = (today_for(user) - timedelta(days=2)).isoformat()
    await add(client, "Mine", assignee="me", due_date=late)
    await add(client, "Claude's", due_date=late)
    assert (await mcp_call(connect, "get_patterns"))["tasks"]["overdue"] == 1


class TestQueue:
  @pytest.mark.asyncio
  async def test_the_last_day_comes_first_and_the_same_run_keeps_its_task(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    whenever = await add(client, "Whenever", description="All of it")
    soon = await add(client, "Soon", due_date=(today_for(user) + timedelta(days=9)).isoformat())
    await add(client, "Mine", assignee="me")

    first = await take(connect)
    again = await take(connect)

    assert (first["task"]["id"], first["left"], first["task"]["status"]) == (soon["id"], 1, "in_progress")
    assert again["task"]["id"] == soon["id"]
    assert "never send" in first["caution"]
    await leave(connect, soon)
    second = await take(connect)
    assert (second["task"]["id"], second["task"]["notes"], second["left"]) == (whenever["id"], "All of it", 0)
    await leave(connect, whenever)
    assert (await take(connect))["task"] is None

  @pytest.mark.asyncio
  async def test_a_routine_waits_for_its_day(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    day = today_for(user)
    task = await add(client, is_recurring=True, rrule_frequency="weekly", rrule_interval=1, due_date=(day + timedelta(days=1)).isoformat())
    assert (await take(connect))["task"] is None
    await change(client, task, due_date=day.isoformat())
    assert (await take(connect))["task"]["id"] == task["id"]

  @pytest.mark.asyncio
  async def test_is_ones_own(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    assert (await take(connect, token="token-b"))["task"] is None
    await mcp_call_error(connect, "hand_back_task", {"task_id": task["id"], "reason": "x"}, token="token-b")
    assert (await read(client, task))["assignee"] == "claude"

  @pytest.mark.asyncio
  async def test_is_handed_back_with_a_question_and_out_again(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    await take(connect)
    await mcp_call(connect, "hand_back_task", {"task_id": task["id"], "reason": "How much data do you use?"})

    now = await read(client, task)
    assert (now["assignee"], now["status"], now["returned_reason"]) == ("me", "todo", "How much data do you use?")
    assert (await today(client))["returned"] == [{"task_id": task["id"], "title": task["title"], "reason": "How much data do you use?"}]
    assert "isn't one Claude has" in await mcp_call_error(connect, "hand_back_task", {"task_id": task["id"], "reason": "x"})

    await change(client, task, assignee="claude", description="About 5 GB")

    assert (await today(client))["returned"] == []
    assert (await take(connect))["task"]["notes"] == "About 5 GB"

  @pytest.mark.asyncio
  async def test_keeping_a_returned_one_clears_the_reason(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    await mcp_call(connect, "hand_back_task", {"task_id": task["id"], "reason": "Needs a password"})
    assert (await change(client, task, assignee="me"))["returned_reason"] is None


class TestResult:
  @pytest.mark.asyncio
  async def test_done_ticks_the_task_off_and_keeps_the_result(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client, description="Mine")
    await take(connect)
    await leave(connect, task)
    assert (await read(client, task))["status"] == "in_review"
    [work] = (await today(client))["ready"]
    assert (work["assigned"], work["task_title"]) == (True, task["title"])

    assert await approve(client, work, done=True) == {"task_id": task["id"], "task_title": task["title"], "created": False}

    now = await read(client, task)
    assert (now["status"], now["description"]) == ("done", f"Mine\n\n{WORK['result']}")
    assert (await today(client))["ready"] == []

    reopened = (await client.post(f"/v1/tasks/{task['id']}/reopen")).json()
    assert (reopened["status"], reopened["assignee"]) == ("todo", "me")

  @pytest.mark.asyncio
  async def test_taking_it_over_moves_the_result_into_the_task(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    work = await leave(connect, task)
    await approve(client, work, done=False)
    now = await read(client, task)
    assert (now["status"], now["assignee"], now["description"]) == ("todo", "me", WORK["result"])

  @pytest.mark.asyncio
  async def test_sent_back_it_is_done_again_with_what_was_wrong(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    await take(connect)
    work = await leave(connect, task)
    await decide(client, work, "changes", "Not that operator")
    sent_back = await today(client)
    assert (sent_back["being_redone"], sent_back["waiting_for_claude"]) == (0, 1)

    taken = await take(connect)
    assert (taken["task"]["id"], taken["earlier"]) == (task["id"], {"result": WORK["result"], "note": "Not that operator"})
    again = await leave(connect, task, result="Take the big one.")

    assert again["id"] == work["id"]
    now = await today(client)
    assert ([w["result"] for w in now["ready"]], now["being_redone"]) == (["Take the big one."], 0)

  @pytest.mark.asyncio
  async def test_sending_back_can_be_undone(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    work = await leave(connect, task)
    await decide(client, work, "changes", "Shorter")
    await decide(client, work, "ready")
    assert (await read(client, task))["status"] == "in_review"
    assert (await take(connect))["task"] is None

  @pytest.mark.asyncio
  async def test_a_new_version_stays_with_its_task_when_only_the_work_is_named(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    work = await leave(connect, task)
    await decide(client, work, "changes", "Shorter")
    await mcp_call(connect, "prepare_work", {"work": {**WORK, "work_id": work["id"]}})
    assert (await today(client))["ready"][0]["task_id"] == task["id"]
    assert (await read(client, task))["status"] == "in_review"

  @pytest.mark.asyncio
  async def test_what_was_asked_for_gets_through_a_full_pile_and_takes_no_room(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await leave(connect, await add(client, "One"))
    for n in range(4):
      await mcp_call(connect, "prepare_work", {"work": {**WORK, "title": f"Own idea {n}"}})
    await leave(connect, await add(client, "Two"))
    assert "already wait" in await mcp_call_error(connect, "prepare_work", {"work": WORK})
    assert len((await today(client))["ready"]) == 6

  @pytest.mark.asyncio
  async def test_only_a_task_claude_was_given_is_ticked_off(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client, assignee="me")
    work = await leave(connect, task)
    assert (await client.post(f"/v1/prepared/{work['id']}/approve", json={"done": True})).is_client_error
    now = await read(client, task)
    assert (now["status"], now["description"]) == ("todo", None)

  @pytest.mark.asyncio
  @pytest.mark.parametrize(("status", "notes"), [("done", WORK["result"]), ("cancelled", None)])
  async def test_closing_the_task_itself_settles_the_result(self, connect: ConnectFixture, client: AsyncClient, status: str, notes: str | None) -> None:
    task = await add(client)
    await leave(connect, task)
    assert (await change(client, task, status=status))["description"] == notes
    assert (await today(client))["ready"] == []

  @pytest.mark.asyncio
  async def test_a_result_that_does_not_fit_in_the_notes_stays_on_today(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client, description="x" * 19_990)
    await leave(connect, task)
    await change(client, task, status="done")
    assert [w["assigned"] for w in (await today(client))["ready"]] == [False]

  @pytest.mark.asyncio
  async def test_the_next_occurrence_is_claudes_too_without_this_ones_result(self, connect: ConnectFixture, client: AsyncClient, user: User) -> None:
    routine = {"is_recurring": True, "rrule_frequency": "weekly", "rrule_interval": 1, "due_date": today_for(user).isoformat()}
    task = await add(client, description="How to", **routine)
    await leave(connect, task)
    following = (await client.post(f"/v1/tasks/{task['id']}/complete")).json()["next_task"]
    assert (following["assignee"], following["description"], following["status"]) == ("claude", "How to", "todo")

  @pytest.mark.asyncio
  async def test_taking_a_task_back_leaves_its_result_to_use(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add(client)
    work = await leave(connect, task)
    await decide(client, work, "changes", "Shorter")
    assert (await change(client, task, assignee="me"))["status"] == "todo"
    now = await today(client)
    assert ([w["assigned"] for w in now["ready"]], now["being_redone"]) == ([False], 0)


class TestNotDone:
  async def _task(self, session: AsyncSession, task: dict[str, Any], **fields: Any) -> Task:
    row = await session.get_one(Task, task["id"])
    row.assigned_at = utc_now() - timedelta(hours=12)
    for key, value in fields.items():
      setattr(row, key, value)
    await session.flush()
    return row

  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("fields", "says"),
    [
      ({"tries": 2, "status": "in_progress"}, "twice"),
      ({"tries": 1, "status": "in_progress"}, None),
      ({"due": 2}, "its day is close"),
      ({"due": 3}, None),
      ({"due": 2, "is_recurring": True}, None),
      ({"due": 0, "is_recurring": True}, "its day is close"),
      ({"assigned_at": utc_now() - timedelta(days=8)}, "in a week"),
      ({"assigned_at": utc_now() - timedelta(minutes=30), "due": 0}, None),
      ({"status": "in_review", "due": 0}, None),
      ({"assignee": "me", "due": 0}, None),
    ],
  )
  async def test_comes_back_while_there_is_time(self, client: AsyncClient, session: AsyncSession, user: User, fields: dict[str, Any], says: str | None) -> None:
    due = fields.pop("due", None) if "due" in (fields := dict(fields)) else None
    row = await self._task(session, await add(client), due_date=today_for(user) + timedelta(days=due) if due is not None else None, **fields)
    before = (row.assignee, row.status)

    returned = await assignment_service.hand_back_unfinished(session, utc_now())

    assert [task.id for task in returned] == ([row.id] if says else [])
    if says:
      assert (row.assignee, row.status) == ("me", "todo")
      assert says in (row.returned_reason or "")
    else:
      assert (row.assignee, row.status, row.returned_reason) == (*before, None)

  @pytest.mark.asyncio
  async def test_a_run_that_was_cut_off_counts_as_one_try(self, connect: ConnectFixture, client: AsyncClient, session: AsyncSession) -> None:
    row = await self._task(session, await add(client))
    await take(connect)
    await take(connect)
    assert row.tries == 1
    row.taken_at = utc_now() - timedelta(hours=24)
    await session.flush()
    assert (await take(connect))["task"]["id"] == str(row.id)
    assert row.tries == 2
