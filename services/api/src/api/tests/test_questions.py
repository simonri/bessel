from typing import Any

import pytest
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
