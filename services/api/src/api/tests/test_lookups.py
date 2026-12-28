from datetime import timedelta
from typing import Any

import pytest
from api.common.utils import utc_now
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient

ASKED = "When does my phone plan's low price end?"
LETTER = {"label": "Mail from the operator, 1 January", "url": None}
FOUND = {"found": True, "answer": "On 14 March.", "sources": [LETTER]}
MISSING = {"found": False, "answer": "Not in your mail. The contract is on their site."}


async def ask(client: AsyncClient, text: str = ASKED) -> dict[str, Any]:
  response = await client.post("/v1/lookups", json={"text": text})
  assert response.status_code == 201, response.text
  return response.json()


async def open_ones(client: AsyncClient) -> list[dict[str, Any]]:
  return (await client.get("/v1/lookups")).json()["open"]


async def answer(connect: ConnectFixture, lookup: dict[str, Any], **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "answer_lookup", {"answer": {"lookup_id": lookup["id"], "turn": 1, **FOUND, **more}})


async def refused(connect: ConnectFixture, lookup: dict[str, Any], **more: Any) -> str:
  return await mcp_call_error(connect, "answer_lookup", {"answer": {"lookup_id": lookup["id"], "turn": 1, **FOUND, **more}})


async def change(client: AsyncClient, lookup: dict[str, Any], **body: Any) -> dict[str, Any]:
  response = await client.patch(f"/v1/lookups/{lookup['id']}", json=body)
  assert response.status_code == 200, response.text
  return response.json()


async def follow_up(client: AsyncClient, lookup: dict[str, Any], text: str) -> dict[str, Any]:
  return (await client.post(f"/v1/lookups/{lookup['id']}/follow-up", json={"text": text})).json()


async def earlier(client: AsyncClient, **params: Any) -> list[str]:
  return [item["question"] for item in (await client.get("/v1/lookups/closed", params=params)).json()["items"]]


class TestLookups:
  @pytest.mark.asyncio
  async def test_an_answer_stays_until_the_user_closes_it(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client, f"  {ASKED} "))["lookup"]
    assert (lookup["question"], lookup["state"], lookup["new"]) == (ASKED, "waiting", False)
    [waiting] = (await mcp_call(connect, "get_lookups"))["lookups"]
    assert (waiting["id"], waiting["turn"]) == (lookup["id"], 1)

    await answer(connect, lookup, unsure="The price after", details="More")

    [seen] = await open_ones(client)
    assert (seen["state"], seen["new"]) == ("answered", True)
    last = seen["entries"][-1]
    assert (last["kind"], last["text"], last["unsure"], last["details"], last["sources"]) == ("found", "On 14 March.", "The price after", "More", [LETTER])
    await change(client, lookup, seen=True)
    [read] = await open_ones(client)
    assert (read["state"], read["new"]) == ("answered", False)

    await change(client, lookup, closed=True)
    assert (await client.get("/v1/lookups")).json() == {"open": [], "closed": 1}
    assert await earlier(client) == [ASKED]
    assert "has closed this" in await refused(connect, lookup)
    await change(client, lookup, closed=False)
    assert [item["state"] for item in await open_ones(client)] == ["answered"]

  @pytest.mark.asyncio
  async def test_a_follow_up_keeps_the_conversation_and_is_answered_on_its_own(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    await answer(connect, lookup)
    await change(client, lookup, closed=True)

    again = await follow_up(client, lookup, "What does it cost after?")

    assert (again["state"], again["new"], again["turn"]) == ("waiting", False, 2)
    assert [entry["text"] for entry in again["entries"]] == [ASKED, "On 14 March.", "What does it cost after?"]
    assert "written more since" in await refused(connect, lookup)
    await answer(connect, lookup, turn=2, answer="199 kr.")
    [seen] = await open_ones(client)
    assert (seen["new"], [entry["kind"] for entry in seen["entries"]]) == (True, ["asked", "found", "asked", "found"])

  @pytest.mark.asyncio
  async def test_what_is_not_found_is_tried_three_times_and_then_up_to_the_user(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    for tries in (1, 2):
      assert await answer(connect, lookup, **MISSING, sources=[]) == {"state": "waiting", "tries": tries}
      assert [item["new"] for item in await open_ones(client)] == [False]
    assert await answer(connect, lookup, **MISSING, sources=[]) == {"state": "stuck", "tries": 3}
    assert [item["new"] for item in await open_ones(client)] == [True]
    assert "often enough" in await refused(connect, lookup, **MISSING, sources=[])

    on = await change(client, lookup, again=True)

    assert (on["state"], on["tries"], on["new"]) == ("waiting", 0, False)
    assert (await client.patch(f"/v1/lookups/{lookup['id']}", json={"again": True})).status_code == 409
    # Opened while it was still looked for: the answer is new all the same.
    await change(client, lookup, seen=True)
    assert (await answer(connect, lookup))["state"] == "answered"
    assert [item["new"] for item in await open_ones(client)] == [True]

  @pytest.mark.asyncio
  async def test_an_answer_says_where_it_is_from(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    assert "where the answer is from" in await refused(connect, lookup, sources=[])
    assert "url" in await refused(connect, lookup, sources=[{"label": "Mail", "url": "javascript:alert(1)"}])
    assert "needs an answer" in await refused(connect, lookup, **MISSING, reminder={"title": "Switch plan", "due": "2027-02-20"})

  @pytest.mark.asyncio
  async def test_what_isnt_a_question_says_what_was_done_and_links_its_tasks(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client, "The morning report is too long"))["lookup"]
    task = (await client.post("/v1/tasks", json={"title": "Shorten the report"})).json()
    dealt_with = {"done": True, "answer": "At most 80 words from tomorrow.", "sources": []}
    assert "`done` needs `found`" in await refused(connect, lookup, **dealt_with, found=False)
    assert "No such task" in await refused(connect, lookup, **dealt_with, task_ids=[lookup["id"]])

    await answer(connect, lookup, **dealt_with, task_ids=[task["id"], task["id"]])

    [seen] = await open_ones(client)
    assert (seen["state"], seen["new"], seen["entries"][-1]["done"]) == ("answered", True, True)
    assert seen["entries"][-1]["tasks"] == [{"task_id": task["id"], "title": "Shorten the report"}]
    assert (await ask(client, "The morning report is too long again"))["earlier"]["id"] == lookup["id"]

  @pytest.mark.asyncio
  async def test_a_task_of_someone_else_is_never_linked(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    theirs = (await other_client.post("/v1/tasks", json={"title": "Theirs"})).json()
    assert "No such task" in await refused(connect, lookup, task_ids=[theirs["id"]])

  @pytest.mark.asyncio
  async def test_new_answers_come_first_then_what_needs_the_user(self, connect: ConnectFixture, client: AsyncClient) -> None:
    names = ["waits", "read", "stuck", "older answer", "new answer"]
    asked = {name: (await ask(client, name))["lookup"] for name in names}
    await answer(connect, asked["read"])
    await change(client, asked["read"], seen=True)
    for _ in range(3):
      await answer(connect, asked["stuck"], **MISSING, sources=[])
    await answer(connect, asked["older answer"])
    await answer(connect, asked["new answer"])

    assert [item["question"] for item in await open_ones(client)] == ["new answer", "older answer", "stuck", "read", "waits"]

  @pytest.mark.asyncio
  async def test_a_reminder_is_one_task_that_moves_with_a_better_answer(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    first, better = ((utc_now() + timedelta(days=days)).date().isoformat() for days in (60, 40))
    await answer(connect, lookup, reminder={"title": "Switch plan", "due": first})
    [seen] = await open_ones(client)
    await follow_up(client, lookup, "Sure?")
    await answer(connect, lookup, turn=2, reminder={"title": "Switch plan in time", "due": better})

    [task] = (await client.get("/v1/tasks")).json()["items"]

    assert (task["title"], task["due_date"], task["description"]) == ("Switch plan in time", better, ASKED)
    assert seen["entries"][-1]["reminder"] == {"title": "Switch plan", "due": first, "task_id": task["id"]}

  @pytest.mark.asyncio
  async def test_becomes_a_task_with_the_answer_in_it(self, connect: ConnectFixture, client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    source = {"label": "Their prices", "url": "https://example.com/prices"}
    await answer(connect, lookup, next_step="Switch plan", unsure="The fee", details="**109** a month", sources=[source, LETTER])

    made = (await client.post(f"/v1/lookups/{lookup['id']}/task")).json()

    task = (await client.get(f"/v1/tasks/{made['task_id']}")).json()
    assert (made["task_title"], task["title"]) == ("Switch plan", "Switch plan")
    assert task["description"] == (
      f"{ASKED}\n\nOn 14 March.\n\n**109** a month\n\nNot certain: The fee\n\n- [Their prices](https://example.com/prices)\n- {LETTER['label']}"
    )
    assert await open_ones(client) == []
    assert (await client.post(f"/v1/lookups/{lookup['id']}/task")).status_code == 409

  @pytest.mark.asyncio
  async def test_the_same_question_again_brings_back_the_old_answer(self, connect: ConnectFixture, client: AsyncClient) -> None:
    old = (await ask(client))["lookup"]
    assert (await ask(client, "When does the low price of my phone plan end"))["earlier"] is None
    await answer(connect, old)
    await change(client, old, closed=True)

    assert (await ask(client, "When does the low price of my phone plan end?"))["earlier"]["id"] == old["id"]
    assert (await ask(client, "Which vaccines do we need for the trip?"))["earlier"] is None

  @pytest.mark.asyncio
  async def test_earlier_ones_are_found_by_any_word_in_them(self, connect: ConnectFixture, client: AsyncClient) -> None:
    for text, details in ((ASKED, "Bindningstiden är slut"), ("Do we need 100% wool?", None)):
      lookup = (await ask(client, text))["lookup"]
      await answer(connect, lookup, details=details)
      await change(client, lookup, closed=True)
    await ask(client, "Still open wool")

    assert await earlier(client) == ["Do we need 100% wool?", ASKED]
    assert await earlier(client, search="bindningstiden phone") == [ASKED]
    assert await earlier(client, search="100%") == ["Do we need 100% wool?"]
    assert await earlier(client, search="wool phone") == []
    assert await earlier(client, search="1_0%") == []
    assert await earlier(client, search="found") == []
    [found] = (await mcp_call(connect, "get_lookups", {"search": "wool"}))["lookups"]
    assert found["question"] == "Do we need 100% wool?"

  @pytest.mark.asyncio
  async def test_nothing_empty_is_asked(self, client: AsyncClient) -> None:
    assert (await client.post("/v1/lookups", json={"text": "   "})).status_code == 422

  @pytest.mark.asyncio
  async def test_is_ones_own(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    lookup = (await ask(client))["lookup"]
    await answer(connect, lookup)
    path = f"/v1/lookups/{lookup['id']}"

    assert (await other_client.get("/v1/lookups")).json() == {"open": [], "closed": 0}
    assert (await ask(other_client))["earlier"] is None
    assert (await other_client.patch(path, json={"closed": True})).status_code == 404
    assert (await other_client.post(f"{path}/follow-up", json={"text": "And?"})).status_code == 404
    assert (await other_client.post(f"{path}/task")).status_code == 404
    theirs = (await mcp_call(connect, "get_lookups", token="token-b"))["lookups"]
    assert lookup["id"] not in [item["id"] for item in theirs]
    error = await mcp_call_error(connect, "answer_lookup", {"answer": {"lookup_id": lookup["id"], "turn": 1, **FOUND}}, token="token-b")
    assert "gone" in error

    await change(client, lookup, closed=True)
    assert await earlier(other_client) == []
    assert (await mcp_call(connect, "get_lookups", {"search": "phone"}, token="token-b"))["lookups"] == []
