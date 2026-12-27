"""What assistants change in memory, seen and taken back by the user; the day's focus; decisions and chapters."""

from datetime import timedelta
from typing import Any

import pytest
from api.common.utils import utc_now
from api.mcp.dates import DAY_STARTS
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient


async def remember(connect: ConnectFixture, attribute: str, statement: str, **more: Any) -> str:
  fact = {"area": "food", "attribute": attribute, "statement": statement, "kind": "stated", **more}
  [result] = (await mcp_call(connect, "remember", {"facts": [fact]}))["results"]
  return result["fact"]["id"]


async def revise(connect: ConnectFixture, **change: Any) -> None:
  [result] = (await mcp_call(connect, "revise_memory", {"changes": [change]}))["results"]
  assert result["error"] is None


async def changes(client: AsyncClient) -> list[dict[str, Any]]:
  return (await client.get("/v1/memory/changes")).json()["changes"]


async def facts(client: AsyncClient) -> dict[str, str]:
  return {f["attribute"]: f["statement"] for f in (await client.get("/v1/memory/facts")).json()["facts"]}


async def undo(client: AsyncClient, title: str, action: str) -> int:
  [change] = [c for c in await changes(client) if c["title"] == title and c["action"] == action and not c["undone"]]
  return (await client.post(f"/v1/memory/changes/{change['id']}/undo")).status_code


class TestChanges:
  @pytest.mark.asyncio
  async def test_shows_how_it_was_and_became(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await revise(connect, fact_id=fact_id, action="update", statement="Drinks three cups")

    latest, first = await changes(client)

    assert (first["action"], first["before"], first["after"]) == ("added", None, "Drinks two cups")
    assert (latest["action"], latest["before"], latest["after"]) == ("changed", "Drinks two cups", "Drinks three cups")

  @pytest.mark.asyncio
  async def test_seeing_a_fact_again_is_no_change(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await revise(connect, fact_id=fact_id, action="confirm", evidence=[{"source": "user"}])
    assert len(await changes(client)) == 1

  @pytest.mark.asyncio
  async def test_what_the_user_does_by_hand_is_not_an_assistants_change(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await client.patch(f"/v1/memory/facts/{fact_id}", json={"statement": "Drinks tea"})
    assert len(await changes(client)) == 1

  @pytest.mark.asyncio
  async def test_undoing_an_update_brings_back_the_words(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups", sensitivity="health")
    await revise(connect, fact_id=fact_id, action="update", statement="Never drinks it", sensitivity="normal")

    assert await undo(client, "coffee", "changed") == 204

    [fact] = (await client.get("/v1/memory/facts")).json()["facts"]
    assert (fact["statement"], fact["sensitivity"]) == ("Drinks two cups", "health")
    assert (await changes(client))[0]["undone"] is True

  @pytest.mark.asyncio
  @pytest.mark.parametrize("which", ["replaced", "added"])
  async def test_a_replaced_fact_and_its_replacement_are_undone_as_one(self, connect: ConnectFixture, client: AsyncClient, which: str) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    before = {c["id"] for c in await changes(client)}
    await revise(connect, fact_id=fact_id, action="supersede", statement="Stopped drinking it")
    [change] = [c for c in await changes(client) if c["id"] not in before and c["action"] == which]

    assert (await client.post(f"/v1/memory/changes/{change['id']}/undo")).status_code == 204

    assert await facts(client) == {"coffee": "Drinks two cups"}
    assert all(c["undone"] for c in await changes(client) if c["id"] not in before)

  @pytest.mark.asyncio
  async def test_undoing_a_merge_splits_them_again(self, connect: ConnectFixture, client: AsyncClient) -> None:
    kept = await remember(connect, "coffee", "Drinks two cups")
    folded = await remember(connect, "morning drink", "Coffee in the morning")
    await revise(connect, fact_id=folded, action="merge", into_id=kept, statement="Two cups in the morning")
    assert await facts(client) == {"coffee": "Two cups in the morning"}

    assert await undo(client, "morning drink", "replaced") == 204

    assert await facts(client) == {"coffee": "Drinks two cups", "morning drink": "Coffee in the morning"}

  @pytest.mark.asyncio
  async def test_undoing_an_ended_or_added_fact(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await revise(connect, fact_id=fact_id, action="end")
    assert await facts(client) == {}

    assert await undo(client, "coffee", "ended") == 204
    assert await facts(client) == {"coffee": "Drinks two cups"}
    assert await undo(client, "coffee", "added") == 204
    assert await facts(client) == {}

  @pytest.mark.asyncio
  async def test_refuses_what_has_changed_since_and_changes_nothing(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await revise(connect, fact_id=fact_id, action="update", statement="Drinks three cups")
    await client.patch(f"/v1/memory/facts/{fact_id}", json={"statement": "Drinks tea"})

    assert await undo(client, "coffee", "changed") == 409
    assert await facts(client) == {"coffee": "Drinks tea"}

  @pytest.mark.asyncio
  async def test_refuses_to_undo_twice(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await remember(connect, "coffee", "Drinks two cups")
    [change] = await changes(client)
    assert (await client.post(f"/v1/memory/changes/{change['id']}/undo")).status_code == 204
    assert (await client.post(f"/v1/memory/changes/{change['id']}/undo")).status_code == 409

  @pytest.mark.asyncio
  async def test_refuses_to_bring_back_what_something_newer_has_replaced(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await revise(connect, fact_id=fact_id, action="end")
    await remember(connect, "coffee", "Drinks tea")

    assert await undo(client, "coffee", "ended") == 409
    assert await facts(client) == {"coffee": "Drinks tea"}
    assert [c["undone"] for c in await changes(client)] == [False, False, False]

  @pytest.mark.asyncio
  async def test_lists_the_latest_up_to_the_limit(self, connect: ConnectFixture, client: AsyncClient) -> None:
    for attribute in ("coffee", "bread", "fish"):
      await remember(connect, attribute, f"Likes {attribute}")
    listed = (await client.get("/v1/memory/changes", params={"limit": 2})).json()["changes"]
    assert [c["title"] for c in listed] == ["fish", "bread"]

  @pytest.mark.asyncio
  async def test_events_and_people_come_back_too(self, connect: ConnectFixture, client: AsyncClient) -> None:
    event = {"title": "Dinner", "happened_on": "2026-05-03", "category": "family"}
    await mcp_call(connect, "save_events", {"events": [event]})
    [saved] = (await client.get("/v1/memory/events")).json()["events"]
    moved = {**event, "event_id": saved["id"], "happened_on": "2026-06-01", "category": "travel"}
    await mcp_call(connect, "save_events", {"events": [moved]})
    await mcp_call(connect, "save_person", {"name": "Anna", "relation": "Cousin"})
    await mcp_call(connect, "save_person", {"name": "Anna", "relation": "Friend"})

    assert await undo(client, "Dinner", "changed") == 204
    assert await undo(client, "Anna", "changed") == 204

    [back] = (await client.get("/v1/memory/events")).json()["events"]
    assert (back["happened_on"], back["category"]) == ("2026-05-03", "family")
    assert [p["relation"] for p in (await client.get("/v1/memory/people")).json()["people"]] == ["Cousin"]


class TestFocus:
  TODAY = (utc_now() - DAY_STARTS).date().isoformat()

  async def shown(self, client: AsyncClient) -> dict[str, Any] | None:
    return (await client.get("/v1/focus", params={"day": self.TODAY})).json()["focus"]

  @pytest.mark.asyncio
  async def test_is_chosen_shown_and_done(self, connect: ConnectFixture, client: AsyncClient) -> None:
    assert await self.shown(client) is None
    await mcp_call(connect, "set_focus", {"title": "Pay the invoice", "why": "Due tomorrow", "day": self.TODAY})

    focus = await self.shown(client)
    assert focus is not None
    assert (focus["title"], focus["why"], focus["done"]) == ("Pay the invoice", "Due tomorrow", False)
    await client.patch(f"/v1/focus/{focus['id']}", json={"done": True})

    history = await mcp_call(connect, "get_focus", {"days": 7})
    assert (history["done"], [d["title"] for d in history["days"]]) == (1, ["Pay the invoice"])

  @pytest.mark.asyncio
  async def test_done_can_be_taken_back(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await mcp_call(connect, "set_focus", {"title": "Write the report", "why": "Due"})
    focus = await self.shown(client)
    assert focus is not None
    for done in (True, True, False):
      assert (await client.patch(f"/v1/focus/{focus['id']}", json={"done": done})).json()["done"] is done
    assert (await self.shown(client) or {})["done"] is False

  @pytest.mark.asyncio
  async def test_choosing_again_replaces_it_and_starts_over(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await mcp_call(connect, "set_focus", {"title": "Pay the invoice", "why": "Due", "day": self.TODAY})
    focus = await self.shown(client)
    assert focus is not None
    await client.patch(f"/v1/focus/{focus['id']}", json={"done": True})

    same = await mcp_call(connect, "set_focus", {"title": "Pay the invoice", "why": "Due today", "day": self.TODAY})
    other = await mcp_call(connect, "set_focus", {"title": "Call the bank", "why": "They close", "day": self.TODAY})

    assert (same["done"], other["done"], other["id"]) == (True, False, focus["id"])

  @pytest.mark.asyncio
  async def test_finishing_its_task_finishes_it(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "Pay the invoice"})).json()
    await mcp_call(connect, "set_focus", {"title": "Pay it", "why": "Due", "day": self.TODAY, "task_id": task["id"]})
    await client.post(f"/v1/tasks/{task['id']}/complete")
    focus = await self.shown(client)
    assert focus is not None and focus["done"] is True

  @pytest.mark.asyncio
  async def test_is_ones_own(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "Mine"})).json()
    await mcp_call(connect, "set_focus", {"title": "Mine", "why": "Due", "day": self.TODAY})
    focus = await self.shown(client)
    assert focus is not None

    assert (await other_client.get("/v1/focus", params={"day": self.TODAY})).json() == {"focus": None}
    assert (await other_client.patch(f"/v1/focus/{focus['id']}", json={"done": True})).status_code == 404
    assert (await mcp_call(connect, "get_focus", token="token-b"))["days"] == []
    stolen = {"title": "Theirs", "why": "x", "day": self.TODAY, "task_id": task["id"]}
    assert "No task" in await mcp_call_error(connect, "set_focus", stolen, token="token-b")
    await mcp_call(connect, "set_focus", {"title": "Theirs", "why": "x", "day": self.TODAY}, token="token-b")
    unchanged = await self.shown(client)
    assert unchanged is not None and unchanged["title"] == "Mine"


class TestChapters:
  WEEK = {"title": "Week 19", "kind": "chapter", "happened_on": "2026-05-04", "ended_on": "2026-05-10"}

  @pytest.mark.asyncio
  async def test_told_again_replaces_it_and_stays_out_of_what_happened(self, connect: ConnectFixture, client: AsyncClient) -> None:
    dinner = {"title": "Dinner", "happened_on": "2026-05-06"}
    await mcp_call(connect, "save_events", {"events": [self.WEEK, dinner]})
    await mcp_call(connect, "save_events", {"events": [{**self.WEEK, "title": "A calm week"}]})

    async def titles(**params: str) -> list[str]:
      return [e["title"] for e in (await client.get("/v1/memory/events", params=params)).json()["events"]]

    assert await titles(kind="chapter") == ["A calm week"]
    assert await titles(diary="false") == ["Dinner"]
    assert sorted(await titles()) == ["A calm week", "Dinner"]

  @pytest.mark.asyncio
  async def test_needs_a_last_day(self, connect: ConnectFixture) -> None:
    async with connect() as client:
      assert (await client.call_tool("save_events", {"events": [{**self.WEEK, "ended_on": None}]})).is_error

  @pytest.mark.asyncio
  async def test_the_latest_one_is_in_the_profile(self, connect: ConnectFixture) -> None:
    today = utc_now().date()
    spans = [(today - timedelta(days=20), "Older"), (today - timedelta(days=9), "Latest")]
    week = [{"title": t, "kind": "chapter", "happened_on": d.isoformat(), "ended_on": (d + timedelta(days=6)).isoformat()} for d, t in spans]
    await mcp_call(connect, "save_events", {"events": week})
    assert [e["title"] for e in (await mcp_call(connect, "get_profile"))["timeline"]] == ["Latest"]


class TestDecisions:
  @pytest.mark.asyncio
  async def test_come_up_when_it_is_time_to_look_back_until_told_how_it_went(self, connect: ConnectFixture) -> None:
    today = utc_now().date()
    decision = {"title": "Took the offer", "category": "decision", "happened_on": "2026-05-01", "detail": "Expect more time"}
    await mcp_call(
      connect,
      "save_events",
      {
        "events": [
          {**decision, "review_on": today.isoformat()},
          {**decision, "title": "Later", "review_on": (today + timedelta(days=2)).isoformat()},
        ]
      },
    )

    [due] = (await mcp_call(connect, "review_memory"))["decisions_due"]
    assert due["title"] == "Took the offer"
    assert (await mcp_call(connect, "review_memory", token="token-b"))["decisions_due"] == []

    await mcp_call(connect, "save_events", {"events": [{**decision, "event_id": due["id"], "review_on": due["review_on"], "outcome": "Less time, more money"}]})
    assert (await mcp_call(connect, "review_memory"))["decisions_due"] == []


class TestChangesAreOnesOwn:
  @pytest.mark.asyncio
  async def test_another_user_neither_sees_nor_undoes_them(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    await remember(connect, "coffee", "Drinks two cups")
    [change] = await changes(client)
    assert (await other_client.get("/v1/memory/changes")).json() == {"changes": []}
    assert (await other_client.post(f"/v1/memory/changes/{change['id']}/undo")).status_code == 404
    assert await facts(client) == {"coffee": "Drinks two cups"}


async def people(client: AsyncClient) -> dict[str, dict[str, Any]]:
  return {person["name"]: person for person in (await client.get("/v1/memory/people")).json()["people"]}


class TestWhoItIsAbout:
  @pytest.mark.asyncio
  async def test_a_change_of_people_alone_is_shown_and_undone(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups", people=["Anna"])
    await revise(connect, fact_id=fact_id, action="update", people=["Bertil"])

    [change] = [c for c in await changes(client) if c["title"] == "coffee" and c["action"] == "changed"]
    assert (change["before"], change["after"]) == ("Drinks two cups (about Anna)", "Drinks two cups (about Bertil)")

    assert await undo(client, "coffee", "changed") == 204
    [fact] = (await client.get("/v1/memory/facts")).json()["facts"]
    assert fact["people"] == ["Anna"]

  @pytest.mark.asyncio
  async def test_neither_half_of_a_merge_can_be_undone(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await mcp_call(connect, "save_person", {"name": "Mother", "birthday": "1960-01-02"})
    eva = await mcp_call(connect, "save_person", {"name": "Eva Berg"})
    await mcp_call(connect, "save_person", {"name": "Mother", "same_as": eva["id"]})
    assert await undo(client, "Eva Berg", "changed") == 409
    assert (await client.get(f"/v1/memory/people/{eva['id']}")).json()["person"]["birthday"] == "1960-01-02"

  @pytest.mark.asyncio
  async def test_someone_with_a_life_stored_cant_be_taken_back(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await mcp_call(connect, "save_events", {"events": [{"title": "Moved to Oslo", "happened_on": "2020-01-01", "about": "Anna"}]})
    assert await undo(client, "Anna", "added") == 409
    assert [event["title"] for event in (await mcp_call(connect, "get_person", {"name": "Anna"}))["life"]] == ["Moved to Oslo"]


class TestUndoAndForget:
  @pytest.mark.asyncio
  async def test_undo_keeps_what_was_confirmed_since(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "coffee", "Drinks two cups")
    await revise(connect, fact_id=fact_id, action="update", importance=5)
    await revise(connect, fact_id=fact_id, action="confirm", evidence=[{"source": "user", "note": "said so again"}])
    assert await undo(client, "coffee", "changed") == 204
    [fact] = (await client.get("/v1/memory/facts")).json()["facts"]
    assert (fact["importance"], fact["confirm_count"]) == (3, 2)
    assert [item["note"] for item in fact["evidence"]] == ["said so again"]

  @pytest.mark.asyncio
  async def test_the_log_forgets_with_the_user(self, connect: ConnectFixture, client: AsyncClient) -> None:
    fact_id = await remember(connect, "secret", "Something private")
    [saved] = (await mcp_call(connect, "save_events", {"events": [{"title": "Private day", "happened_on": "2026-05-03"}]}))["results"]
    await mcp_call(connect, "save_events", {"events": [{"title": "Private life", "happened_on": "2020-01-01", "about": "Anna"}]})
    await client.delete(f"/v1/memory/facts/{fact_id}")
    await client.delete(f"/v1/memory/events/{saved['event']['id']}")
    await client.delete(f"/v1/memory/people/{(await people(client))['Anna']['id']}")
    assert await changes(client) == []


class TestAllOrNothing:
  """A tool that answers with an error has changed nothing, though the request itself is committed."""

  @pytest.mark.asyncio
  async def test_a_refused_revision(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await mcp_call(connect, "save_person", {"name": "Anna Berg"})
    await mcp_call(connect, "save_person", {"name": "Anna Lind"})
    first, second = await remember(connect, "coffee", "Drinks two cups"), await remember(connect, "tea", "Drinks none")
    refused = {"fact_id": first, "action": "update", "statement": "Anna drinks", "people": ["Anna"]}
    fine = {"fact_id": second, "action": "update", "statement": "Drinks one"}
    results = (await mcp_call(connect, "revise_memory", {"changes": [refused, fine]}))["results"]
    assert [bool(result["error"]) for result in results] == [True, False]
    assert await facts(client) == {"coffee": "Drinks two cups", "tea": "Drinks one"}

  @pytest.mark.asyncio
  async def test_a_refused_person(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await mcp_call(connect, "save_person", {"name": "Anna", "relation": "Cousin"})
    unknown = "00000000-0000-0000-0000-000000000001"
    await mcp_call_error(connect, "save_person", {"name": "Anna", "relation": "Boss", "contact_id": unknown})
    assert (await people(client))["Anna"]["relation"] == "Cousin"

  @pytest.mark.asyncio
  async def test_refused_events(self, connect: ConnectFixture, client: AsyncClient) -> None:
    dinner = {"title": "Dinner", "happened_on": "2026-05-03", "people": ["Anna Berg", "Anna Lind"]}
    await mcp_call_error(connect, "save_events", {"events": [dinner, {"title": "Lunch", "happened_on": "2026-05-04", "people": ["Anna"]}]})
    assert (await client.get("/v1/memory/events")).json()["events"] == []
    assert await people(client) == {}


@pytest.mark.asyncio
async def test_an_event_told_again_keeps_what_was_known(connect: ConnectFixture, client: AsyncClient) -> None:
  known = {"title": "Chose the red car", "happened_on": "2026-05-03", "category": "decision", "detail": "Cheaper", "review_on": "2027-01-01"}
  await mcp_call(connect, "save_events", {"events": [{**known, "importance": 5, "people": ["Anna"]}]})
  await mcp_call(connect, "save_events", {"events": [{"title": "Chose the red car", "happened_on": "2026-05-03", "outcome": "Worked out"}]})
  [event] = (await client.get("/v1/memory/events")).json()["events"]
  assert (event["detail"], event["review_on"], event["importance"], event["people"]) == ("Cheaper", "2027-01-01", 5, ["Anna"])
  assert (event["category"], event["outcome"]) == ("decision", "Worked out")
