from typing import Any
from uuid import uuid4

import pytest
from api.postgres import AsyncSession
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient

PHONE = {
  "title": "Three phone plans, compared",
  "why": "Yours ends this month",
  "next_step": "Switch phone plan",
  "result": "Take the **small** one.",
  "unsure": "The price after a year",
}


async def leave(connect: ConnectFixture, **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "prepare_work", {"work": {**PHONE, **more}})


async def waiting(client: AsyncClient) -> dict[str, Any]:
  response = await client.get("/v1/prepared")
  assert response.status_code == 200
  return response.json()


async def decide(client: AsyncClient, work: dict[str, Any], status: str, note: str | None = None) -> int:
  return (await client.patch(f"/v1/prepared/{work['id']}", json={"status": status, "note": note})).status_code


async def approve(client: AsyncClient, work: dict[str, Any]) -> dict[str, Any]:
  response = await client.post(f"/v1/prepared/{work['id']}/approve")
  assert response.status_code == 200, response.text
  return response.json()


async def add_task(client: AsyncClient, **more: Any) -> str:
  response = await client.post("/v1/tasks", json={"title": "Phone", **more})
  return response.json()["id"]


async def read_task(client: AsyncClient, task_id: str) -> dict[str, Any]:
  return (await client.get(f"/v1/tasks/{task_id}")).json()


async def reviewed(connect: ConnectFixture, **more: Any) -> list[dict[str, Any]]:
  return (await mcp_call(connect, "get_prepared_work", **more))["works"]


class TestPreparedWork:
  @pytest.mark.asyncio
  async def test_waits_with_all_of_it_and_becomes_a_task_when_approved(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await leave(connect)
    [work] = (await waiting(client))["ready"]
    assert {key: work[key] for key in PHONE} == PHONE

    approved = await approve(client, work)

    assert (approved["task_title"], approved["created"]) == ("Switch phone plan", True)
    task = await read_task(client, approved["task_id"])
    assert (task["title"], task["description"], task["status"]) == (PHONE["next_step"], PHONE["result"], "todo")
    assert (await waiting(client))["ready"] == []
    [seen] = await reviewed(connect)
    assert (seen["status"], seen["task_id"], seen["result"]) == ("approved", approved["task_id"], None)

  @pytest.mark.asyncio
  async def test_is_added_under_the_notes_of_the_task_it_was_for(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task_id = await add_task(client, description="Mine")
    work = await leave(connect, task_id=task_id)

    approved = await approve(client, work)

    assert approved == {"task_id": task_id, "task_title": "Phone", "created": False}
    task = await read_task(client, task_id)
    assert (task["title"], task["description"]) == ("Phone", f"Mine\n\n{PHONE['result']}")

  @pytest.mark.asyncio
  @pytest.mark.parametrize("state", ["done", "cancelled", "deleted", "full"])
  async def test_gets_a_task_of_its_own_when_that_one_cannot_take_it(
    self, connect: ConnectFixture, client: AsyncClient, session: AsyncSession, state: str
  ) -> None:
    task_id = await add_task(client, description="x" * 19_990 if state == "full" else None)
    work = await leave(connect, task_id=task_id)
    if state == "deleted":
      assert (await client.delete(f"/v1/tasks/{task_id}")).is_success
      await session.flush()
    elif state != "full":
      assert (await client.patch(f"/v1/tasks/{task_id}", json={"status": state})).is_success

    approved = await approve(client, work)

    assert approved["created"] is True
    assert approved["task_id"] != task_id

  @pytest.mark.asyncio
  async def test_is_sent_back_with_what_is_wrong_and_comes_again(self, connect: ConnectFixture, client: AsyncClient) -> None:
    work = await leave(connect)
    assert await decide(client, work, "changes", "  ") == 422
    assert await decide(client, work, "changes", " Not that operator ") == 204
    now = await waiting(client)
    assert (now["ready"], now["being_redone"]) == ([], 1)
    [seen] = await reviewed(connect)
    assert (seen["status"], seen["note"], seen["result"]) == ("changes", "Not that operator", PHONE["result"])

    again = await leave(connect, work_id=work["id"], result="Take the big one.")

    assert again["id"] == work["id"]
    now = await waiting(client)
    assert ([w["result"] for w in now["ready"]], now["being_redone"]) == (["Take the big one."], 0)
    assert (await reviewed(connect))[0]["note"] is None

  @pytest.mark.asyncio
  async def test_dropped_is_gone_until_it_is_taken_back(self, connect: ConnectFixture, client: AsyncClient) -> None:
    work = await leave(connect)
    assert await decide(client, work, "discarded", "Done already") == 204
    assert (await waiting(client))["ready"] == []
    assert (await client.post(f"/v1/prepared/{work['id']}/approve")).status_code == 409
    assert "already discarded" in await mcp_call_error(connect, "prepare_work", {"work": {**PHONE, "work_id": work["id"]}})
    [seen] = await reviewed(connect)
    assert (seen["status"], seen["note"], bool(seen["decided_at"])) == ("discarded", "Done already", True)

    assert await decide(client, work, "ready") == 204

    assert len((await waiting(client))["ready"]) == 1
    assert (await reviewed(connect))[0]["decided_at"] is None

  @pytest.mark.asyncio
  async def test_is_approved_once(self, connect: ConnectFixture, client: AsyncClient) -> None:
    work = await leave(connect)
    await approve(client, work)
    assert (await client.post(f"/v1/prepared/{work['id']}/approve")).status_code == 409
    assert await decide(client, work, "discarded") == 409
    assert len((await client.get("/v1/tasks")).json()["items"]) == 1

  @pytest.mark.asyncio
  async def test_never_piles_up(self, connect: ConnectFixture, client: AsyncClient) -> None:
    works = [await leave(connect, title=f"Thing {n}") for n in range(4)]
    assert await decide(client, works[0], "changes", "Shorter") == 204
    assert "4 things already wait" in await mcp_call_error(connect, "prepare_work", {"work": PHONE})
    await leave(connect, work_id=works[0]["id"], title="Shorter thing")
    assert [w["title"] for w in (await waiting(client))["ready"]] == ["Shorter thing", "Thing 1", "Thing 2", "Thing 3"]

    await approve(client, works[1])
    await leave(connect, title="Room for it")
    assert len((await waiting(client))["ready"]) == 4

  @pytest.mark.asyncio
  async def test_is_ones_own(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    work = await leave(connect)
    assert (await waiting(other_client))["ready"] == []
    assert (await other_client.post(f"/v1/prepared/{work['id']}/approve")).status_code == 404
    assert await decide(other_client, work, "discarded") == 404
    assert await reviewed(connect, token="token-b") == []
    await mcp_call_error(connect, "prepare_work", {"work": {**PHONE, "work_id": work["id"]}}, token="token-b")

    theirs = await add_task(other_client)
    assert "No task" in await mcp_call_error(connect, "prepare_work", {"work": {**PHONE, "task_id": theirs}})
    assert "No task" in await mcp_call_error(connect, "prepare_work", {"work": {**PHONE, "task_id": str(uuid4())}})
    assert len((await waiting(client))["ready"]) == 1
