from datetime import timedelta
from typing import Any

import pytest
from api.common.utils import utc_now
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient

PLACE = {"text": "Where do you work best?", "why": "To plan around it", "options": ["Home", "A café"]}


async def ask(connect: ConnectFixture, *questions: dict[str, Any], **more: Any) -> dict[str, Any]:
  return await mcp_call(connect, "ask_questions", {"questions": list(questions)}, **more)


async def waiting(client: AsyncClient) -> list[dict[str, Any]]:
  return (await client.get("/v1/questions")).json()["questions"]


async def answer(client: AsyncClient, question: dict[str, Any], **body: Any) -> int:
  return (await client.post(f"/v1/questions/{question['id']}/answer", json=body)).status_code


class TestQuestions:
  @pytest.mark.asyncio
  async def test_is_asked_answered_with_a_click_and_read_back(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await ask(connect, PLACE)
    [question] = await waiting(client)
    assert (question["text"], question["options"], question["kind"]) == (PLACE["text"], PLACE["options"], "question")

    assert await answer(client, question, chosen=["Home"], note=" In the mornings ") == 204

    assert await waiting(client) == []
    [read] = (await mcp_call(connect, "get_answers"))["questions"]
    assert (read["chosen"], read["note"], read["skipped_at"]) == (["Home"], "In the mornings", None)

  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("multiple", "body", "status"),
    [
      (False, {"chosen": ["Home", "A café"]}, 400),
      (True, {"chosen": ["Home", "A café"]}, 204),
      (False, {"chosen": ["The moon"]}, 400),
      (False, {"chosen": [], "note": "  "}, 400),
      (False, {"note": "On trains"}, 204),
    ],
  )
  async def test_takes_only_answers_that_fit(self, connect: ConnectFixture, client: AsyncClient, multiple: bool, body: dict[str, Any], status: int) -> None:
    await ask(connect, {**PLACE, "multiple": multiple})
    [question] = await waiting(client)
    assert await answer(client, question, **body) == status
    assert len(await waiting(client)) == (0 if status == 204 else 1)

  @pytest.mark.asyncio
  async def test_the_same_question_is_not_asked_again_even_when_skipped(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await ask(connect, PLACE)
    [question] = await waiting(client)
    assert (await client.post(f"/v1/questions/{question['id']}/skip")).status_code == 204
    assert await waiting(client) == []
    assert await answer(client, question, chosen=["Home"]) == 409

    again = await ask(connect, {**PLACE, "text": "where do you  work best"}, {"text": "And worst?"})

    assert again["already_asked"] == ["where do you  work best"]
    assert [q["text"] for q in await waiting(client)] == ["And worst?"]
    assert {q["text"]: bool(q["skipped_at"]) for q in (await mcp_call(connect, "get_answers"))["questions"]} == {PLACE["text"]: True, "And worst?": False}

  @pytest.mark.asyncio
  async def test_several_answers_are_kept_in_the_order_they_were_offered(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await ask(connect, {**PLACE, "options": ["Home", "A café", "Home", "The office"], "multiple": True})
    [question] = await waiting(client)
    assert question["options"] == ["Home", "A café", "The office"]

    assert await answer(client, question, chosen=["The office", "Home"]) == 204

    [read] = (await mcp_call(connect, "get_answers"))["questions"]
    assert read["chosen"] == ["Home", "The office"]

  @pytest.mark.asyncio
  async def test_twice_in_one_go_is_asked_once(self, connect: ConnectFixture, client: AsyncClient) -> None:
    result = await ask(connect, PLACE, {**PLACE, "text": f"{PLACE['text']} "})
    assert (len(result["asked"]), len(result["already_asked"])) == (1, 1)
    assert len(await waiting(client)) == 1

  @pytest.mark.asyncio
  async def test_never_piles_up(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await ask(connect, *({"text": f"Question {n}"} for n in range(10)))
    assert "already waiting" in await mcp_call_error(connect, "ask_questions", {"questions": [{"text": "One more"}]})
    assert len(await waiting(client)) == 10

  @pytest.mark.asyncio
  async def test_more_than_fit_are_all_refused(self, connect: ConnectFixture, client: AsyncClient) -> None:
    await ask(connect, *({"text": f"Question {n}"} for n in range(8)))
    await mcp_call_error(connect, "ask_questions", {"questions": [{"text": f"Another {n}"} for n in range(3)]})
    assert len(await waiting(client)) == 8

  @pytest.mark.asyncio
  async def test_are_ones_own(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    await ask(connect, PLACE)
    [question] = await waiting(client)
    assert await waiting(other_client) == []
    assert await answer(other_client, question, chosen=["Home"]) == 404
    assert (await other_client.post(f"/v1/questions/{question['id']}/skip")).status_code == 404
    assert (await mcp_call(connect, "get_answers", token="token-b"))["questions"] == []
    assert len((await ask(connect, PLACE, token="token-b"))["asked"]) == 1
    assert len(await waiting(client)) == 1


TODAY = utc_now().date()
FAR = (TODAY + timedelta(days=30)).isoformat()


async def add_task(client: AsyncClient, **fields: Any) -> dict[str, Any]:
  return (await client.post("/v1/tasks", json={"title": "Film the video", "due_date": TODAY.isoformat(), **fields})).json()


async def get_task(client: AsyncClient, task: dict[str, Any]) -> dict[str, Any]:
  return (await client.get(f"/v1/tasks/{task['id']}")).json()


async def ask_about(connect: ConnectFixture, client: AsyncClient, task: dict[str, Any]) -> dict[str, Any]:
  steps = [
    {"option": "Later", "task_id": task["id"], "do": "move", "day": FAR},
    {"option": "It's done", "task_id": task["id"], "do": "done"},
    {"option": "Let it go", "task_id": task["id"], "do": "drop"},
  ]
  await ask(connect, {"text": "What about the video?", "options": ["Later", "It's done", "Let it go", "Not sure"], "steps": steps})
  [question] = await waiting(client)
  return question


class TestSteps:
  """An answer can do what it says to a task, at once, and be taken back."""

  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("option", "due", "status"),
    [
      ("Later", FAR, "in_progress"),
      ("It's done", TODAY.isoformat(), "done"),
      ("Let it go", TODAY.isoformat(), "cancelled"),
      ("Not sure", TODAY.isoformat(), "in_progress"),
    ],
  )
  async def test_the_click_does_it_and_reopening_puts_it_back(self, connect: ConnectFixture, client: AsyncClient, option: str, due: str, status: str) -> None:
    task = await add_task(client, status="in_progress")
    question = await ask_about(connect, client, task)
    assert [(s["option"], s["task_title"], s["do"], s["day"]) for s in question["steps"]] == [
      ("Later", "Film the video", "move", FAR),
      ("It's done", "Film the video", "done", None),
      ("Let it go", "Film the video", "drop", None),
    ]

    assert await answer(client, question, chosen=[option]) == 204

    after = await get_task(client, task)
    assert (after["due_date"], after["status"]) == (due, status)
    [read] = (await mcp_call(connect, "get_answers"))["questions"]
    assert (read["taken"] or {}).get("option") == (None if option == "Not sure" else option)

    assert (await client.post(f"/v1/questions/{question['id']}/reopen")).status_code == 204

    back = await get_task(client, task)
    assert (back["due_date"], back["status"], back["completed_at"]) == (TODAY.isoformat(), "in_progress", None)
    assert [q["id"] for q in await waiting(client)] == [question["id"]]
    assert (await client.post(f"/v1/questions/{question['id']}/reopen")).status_code == 409

  @pytest.mark.asyncio
  async def test_ones_own_words_win_over_the_click(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add_task(client)
    question = await ask_about(connect, client, task)
    assert await answer(client, question, chosen=["Let it go"], note="After the summer") == 204
    assert (await get_task(client, task))["status"] == "todo"

  @pytest.mark.asyncio
  async def test_reopening_leaves_what_changed_since(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add_task(client)
    question = await ask_about(connect, client, task)
    await answer(client, question, chosen=["Later"])
    moved_again = (TODAY + timedelta(days=3)).isoformat()
    await client.patch(f"/v1/tasks/{task['id']}", json={"due_date": moved_again})
    await client.post(f"/v1/questions/{question['id']}/reopen")
    assert (await get_task(client, task))["due_date"] == moved_again

  @pytest.mark.asyncio
  async def test_a_closed_task_takes_no_step(self, connect: ConnectFixture, client: AsyncClient) -> None:
    task = await add_task(client)
    question = await ask_about(connect, client, task)
    await client.post(f"/v1/tasks/{task['id']}/complete")
    [question] = await waiting(client)
    assert question["steps"] == []
    assert await answer(client, question, chosen=["Let it go"]) == 204
    assert (await get_task(client, task))["status"] == "done"

  @pytest.mark.asyncio
  async def test_a_day_that_has_passed_is_no_longer_offered(self, connect: ConnectFixture, client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    task = await add_task(client)
    await ask_about(connect, client, task)
    monkeypatch.setattr("api.questions.service.today_for", lambda _: TODAY + timedelta(days=31))
    [question] = await waiting(client)
    assert [step["do"] for step in question["steps"]] == ["done", "drop"]
    assert await answer(client, question, chosen=["Later"]) == 204
    assert (await get_task(client, task))["due_date"] == TODAY.isoformat()

  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("step", "more", "says"),
    [
      ({"option": "Home", "do": "move"}, {}, "goes with move"),
      ({"option": "Home", "do": "done", "day": FAR}, {}, "goes with move"),
      ({"option": "Home", "do": "move", "day": "yesterday"}, {}, "already passed"),
      ({"option": "Elsewhere", "do": "done"}, {}, "one of the options"),
      ({"option": "Home", "do": "done"}, {"multiple": True}, "one answer"),
    ],
  )
  async def test_steps_that_make_no_sense_are_refused(
    self, connect: ConnectFixture, client: AsyncClient, step: dict[str, Any], more: dict[str, Any], says: str
  ) -> None:
    task = await add_task(client)
    question = {**PLACE, **more, "steps": [{**step, "task_id": task["id"]}]}
    assert says in await mcp_call_error(connect, "ask_questions", {"questions": [question]})
    assert await waiting(client) == []

  @pytest.mark.asyncio
  async def test_only_ones_own_tasks(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    task = await add_task(other_client)
    question = {**PLACE, "steps": [{"option": "Home", "task_id": task["id"], "do": "drop"}]}
    assert "not found" in await mcp_call_error(connect, "ask_questions", {"questions": [question]})
    mine = await ask_about(connect, client, await add_task(client))
    await answer(client, mine, chosen=["Later"])
    assert (await other_client.post(f"/v1/questions/{mine['id']}/reopen")).status_code == 404
