from datetime import timedelta
from typing import Any

import pytest
from api.common.utils import utc_now
from api.models.user import User
from api.models.whatsapp_message import WhatsAppMessage, WhatsAppReaction
from api.postgres import AsyncSession
from api.tests.fixtures.mcp import ConnectFixture, mcp_call
from httpx import AsyncClient
from pytest_mock import MockerFixture
from sqlalchemy import select, update


def message(message_id: str, text: str | None, **changes: Any) -> dict[str, Any]:
  return {
    "chat_id": "anna",
    "message_id": message_id,
    "chat_name": "Anna",
    "is_group": False,
    "sender": "Anna",
    "sent_at": "2026-12-01T10:00:00Z",
    "text": text,
  } | changes


async def send(client: AsyncClient, headers: dict[str, str], *messages: dict[str, Any]) -> None:
  response = await client.post("/v1/whatsapp/messages", json={"messages": list(messages)}, headers=headers)
  assert response.status_code == 204, response.text


def reaction(message_id: str, emoji: str | None, *, minute: int = 1, **changes: Any) -> dict[str, Any]:
  return {
    "chat_id": "anna",
    "message_id": message_id,
    "sender_id": "anna",
    "sender": "Anna",
    "reacted_at": f"2026-12-01T11:{minute:02}:00Z",
    "emoji": emoji,
  } | changes


async def react(client: AsyncClient, headers: dict[str, str], *reactions: dict[str, Any]) -> None:
  response = await client.post("/v1/whatsapp/messages", json={"messages": [], "reactions": list(reactions)}, headers=headers)
  assert response.status_code == 204, response.text


async def texts(connect: ConnectFixture, **arguments: Any) -> list[str]:
  return [m["text"] for m in (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"} | arguments))["messages"]]


class TestWhatsApp:
  @pytest.mark.asyncio
  async def test_a_chat_is_listed_and_read_in_order(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(
      client,
      ingest_headers,
      message("2", "Yes", sender=None, sent_at="2026-12-01T10:05:00Z"),
      message("1", "Dinner?"),
      message("9", "Hi all", chat_id="club", chat_name="Club", is_group=True, sent_at="2026-12-02T10:00:00Z"),
    )
    chats = (await mcp_call(connect, "list_whatsapp_chats"))["chats"]
    assert [(c["name"], c["is_group"], c["messages"]) for c in chats] == [("Club", True, 1), ("Anna", False, 2)]
    read = (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"}))["messages"]
    assert [(m["sender"], m["text"]) for m in read] == [("Anna", "Dinner?"), (None, "Yes")]

  @pytest.mark.asyncio
  async def test_an_edit_replaces_and_a_deletion_deletes(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, message("1", "Dinner at 7"), message("2", "Oops"), message("3", "First"), message("3", "Edited at once"))
    await send(client, ingest_headers, message("1", "Dinner at 8"), message("2", None))
    assert sorted(await texts(connect)) == ["Dinner at 8", "Edited at once"]

  @pytest.mark.asyncio
  async def test_a_call_is_read_in_its_place_and_keeps_when_it_began(
    self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]
  ) -> None:
    await send(client, ingest_headers, message("1", "Call me"), message("2", "Nice to hear you", sent_at="2026-12-01T10:30:00Z"))
    await send(client, ingest_headers, message("call-a", "[voice call]", sent_at="2026-12-01T10:05:00Z"))
    await send(client, ingest_headers, message("call-a", "[voice call, 9 min]", sent_at="2026-12-01T10:40:00Z"))
    assert await texts(connect) == ["Call me", "[voice call, 9 min]", "Nice to hear you"]
    assert [m["text"] for m in (await mcp_call(connect, "search_whatsapp", {"query": "voice call"}))["messages"]] == ["[voice call, 9 min]"]

  @pytest.mark.asyncio
  async def test_a_reaction_is_on_its_message(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, message("1", "Dinner?"), message("2", "Bring wine"), message("1", "Hi", chat_id="club", chat_name="Club"))
    await react(
      client,
      ingest_headers,
      reaction("1", "\N{THUMBS UP SIGN}"),
      reaction("1", "\N{PARTY POPPER}", minute=2, sender_id="me", sender=None),
      reaction("gone", "\N{THUMBS UP SIGN}"),
    )
    read = (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"}))["messages"]
    shown = {m["text"]: [(r["sender"], r["emoji"]) for r in m["reactions"]] for m in read}
    assert shown == {"Dinner?": [("Anna", "\N{THUMBS UP SIGN}"), (None, "\N{PARTY POPPER}")], "Bring wine": []}
    hits = (await mcp_call(connect, "search_whatsapp", {"query": "dinner"}))["messages"]
    assert [r["emoji"] for r in hits[0]["reactions"]] == ["\N{THUMBS UP SIGN}", "\N{PARTY POPPER}"]

  @pytest.mark.asyncio
  async def test_the_latest_reaction_counts_and_can_be_taken_back(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    async def emojis() -> list[str]:
      read = (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"}))["messages"]
      return [r["emoji"] for r in read[0]["reactions"]]

    await send(client, ingest_headers, message("1", "Dinner?"))
    await react(client, ingest_headers, reaction("1", "second", minute=2), reaction("1", "first", minute=1))
    assert await emojis() == ["second"]
    await react(client, ingest_headers, reaction("1", "third", minute=3))
    await react(client, ingest_headers, reaction("1", "late", minute=1))
    await react(client, ingest_headers, reaction("1", None, minute=2))
    assert await emojis() == ["third"]
    await react(client, ingest_headers, reaction("1", None, minute=4, sender_id="someone else"))
    assert await emojis() == ["third"]
    await react(client, ingest_headers, reaction("1", None, minute=4))
    assert await emojis() == []

  @pytest.mark.asyncio
  async def test_a_vote_is_beside_the_emoji_of_the_same_person(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, message("1", "[poll] When?"))
    await react(client, ingest_headers, reaction("1", "x"), reaction("1", "Friday", kind="vote", minute=2))
    [poll] = (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"}))["messages"]
    assert [(r["emoji"], r["vote"]) for r in poll["reactions"]] == [("x", None), (None, "Friday")]
    await react(client, ingest_headers, reaction("1", None, kind="vote", minute=3))
    [poll] = (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"}))["messages"]
    assert [r["emoji"] for r in poll["reactions"]] == ["x"]

  @pytest.mark.asyncio
  async def test_a_reply_shows_what_it_answers(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    def answers(message_id: str, sender: str | None, text: str | None) -> dict[str, Any]:
      return {"reply_to": {"message_id": message_id, "sender": sender, "text": text}}

    async def replies() -> dict[str, Any]:
      read = (await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"}))["messages"]
      return {m["text"]: m["reply_to"] and (m["reply_to"]["sender"], m["reply_to"]["text"]) for m in read}

    await send(
      client,
      ingest_headers,
      message("1", "Dinner at 8? " + "x" * 300),
      message("2", "Yes", sender=None, **answers("1", "Anna", "Dinner at 7?")),
      message("3", "Nice", **answers("gone", None, "[status update] [photo]")),
    )
    shown = await replies()
    assert shown["Yes"][0] == "Anna" and shown["Yes"][1].startswith("Dinner at 8?") and len(shown["Yes"][1]) <= 200
    assert shown["Nice"] == (None, "[status update] [photo]")
    assert [m["reply_to"]["sender"] for m in (await mcp_call(connect, "search_whatsapp", {"query": "yes"}))["messages"]] == ["Anna"]

    await send(client, ingest_headers, message("2", "Yes!", sender=None))
    assert (await replies())["Yes!"][0] == "Anna"
    await send(client, ingest_headers, message("1", None))
    assert (await replies())["Yes!"] == ("Anna", None)

  @pytest.mark.asyncio
  async def test_a_voice_message_keeps_its_words(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, message("1", "[voice message, 0:05]"), message("2", "[voice message, 0:09]", sent_at="2026-12-01T10:01:00Z"))
    await send(client, ingest_headers, message("1", "[voice message, 0:05] See you"))
    assert await texts(connect) == ["[voice message, 0:05] See you", "[voice message, 0:09]"]
    await send(client, ingest_headers, message("1", "[voice message, 0:05]", chat_name="Anna B"))
    assert (await texts(connect))[0] == "[voice message, 0:05] See you"

  @pytest.mark.asyncio
  async def test_a_new_reaction_brings_up_an_old_message(
    self, connect: ConnectFixture, client: AsyncClient, session: AsyncSession, ingest_headers: dict[str, str]
  ) -> None:
    await send(client, ingest_headers, message("1", "Old"), message("2", "Older"))
    await session.execute(update(WhatsAppMessage).values(created_at=utc_now() - timedelta(days=9)))
    assert await texts(connect, arrived_days=1) == []
    await react(client, ingest_headers, reaction("1", "x"))
    assert await texts(connect, arrived_days=1) == ["Old"]
    assert [c["name"] for c in (await mcp_call(connect, "list_whatsapp_chats", {"arrived_days": 1}))["chats"]] == ["Anna"]

  @pytest.mark.asyncio
  async def test_reactions_are_ones_own_encrypted_and_go_with_the_message(
    self,
    client: AsyncClient,
    other_client: AsyncClient,
    session: AsyncSession,
    ingest_headers: dict[str, str],
    other_ingest_headers: dict[str, str],
  ) -> None:
    async def kept() -> list[str]:
      return list((await session.execute(select(WhatsAppReaction.message_id).order_by(WhatsAppReaction.message_id))).scalars())

    await react(client, ingest_headers, reaction("1", "secret"), reaction("2", "secret"))
    assert "secret" not in "".join((await session.execute(select(WhatsAppReaction.encrypted_emoji))).scalars())
    await react(other_client, other_ingest_headers, reaction("1", None, minute=9))
    await send(other_client, other_ingest_headers, message("1", None))
    await other_client.delete("/v1/whatsapp/messages")
    assert await kept() == ["1", "2"]
    await send(client, ingest_headers, message("1", None))
    assert await kept() == ["2"]
    await client.delete("/v1/whatsapp/messages")
    assert await kept() == []

  @pytest.mark.asyncio
  async def test_the_text_is_encrypted_at_rest(self, client: AsyncClient, session: AsyncSession, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, message("1", "A secret"))
    assert "secret" not in (await session.execute(select(WhatsAppMessage.encrypted_text))).scalar_one()

  @pytest.mark.asyncio
  async def test_a_long_chat_starts_at_its_end_and_goes_back(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, *(message(str(n), str(n), sent_at=f"2026-12-01T10:{n // 60:02}:{n % 60:02}Z") for n in range(201)))
    latest = await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"})
    assert ([m["text"] for m in latest["messages"]], latest["next_offset"]) == ([str(n) for n in range(1, 201)], 200)
    earlier = await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna", "offset": 200})
    assert ([m["text"] for m in earlier["messages"]], earlier["next_offset"]) == (["0"], None)

  @pytest.mark.asyncio
  async def test_days_are_the_users_own(
    self, connect: ConnectFixture, client: AsyncClient, user: User, session: AsyncSession, ingest_headers: dict[str, str]
  ) -> None:
    user.timezone = "Europe/Stockholm"
    await session.flush()
    # 23:30 UTC is already the next day in Stockholm.
    await send(client, ingest_headers, message("1", "Late", sent_at="2026-12-01T23:30:00Z"), message("2", "Before", sent_at="2026-12-01T22:30:00Z"))
    assert await texts(connect, start="2026-12-02", end="2026-12-02") == ["Late"]
    assert await texts(connect, end="2026-12-01") == ["Before"]
    hits = await mcp_call(connect, "search_whatsapp", {"query": "late", "start": "2026-12-02"})
    assert [m["text"] for m in hits["messages"]] == ["Late"]
    assert (await mcp_call(connect, "search_whatsapp", {"query": "late", "end": "2026-12-01"}))["messages"] == []

  @pytest.mark.asyncio
  async def test_what_came_in_lately_can_be_asked_for(
    self, connect: ConnectFixture, client: AsyncClient, session: AsyncSession, ingest_headers: dict[str, str]
  ) -> None:
    await send(client, ingest_headers, message("old", "Old"), message("new", "New"), message("c", "Hi", chat_id="club", chat_name="Club"))
    await session.execute(update(WhatsAppMessage).where(WhatsAppMessage.message_id.in_(["old", "c"])).values(created_at=utc_now() - timedelta(days=400)))
    assert await texts(connect, arrived_days=1) == ["New"]
    assert [c["name"] for c in (await mcp_call(connect, "list_whatsapp_chats", {"arrived_days": 1}))["chats"]] == ["Anna"]
    assert sorted(await texts(connect)) == ["New", "Old"]

  @pytest.mark.asyncio
  async def test_a_chat_is_found_by_its_latest_name(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(
      client,
      ingest_headers,
      message("1", "Hi", chat_name="Zed the number"),
      message("2", "Hi", sent_at="2026-12-02T10:00:00Z"),
      message("3", "Hi", chat_id="club", chat_name="Club"),
    )
    assert [c["name"] for c in (await mcp_call(connect, "list_whatsapp_chats", {"name": "ann"}))["chats"]] == ["Anna"]
    assert (await mcp_call(connect, "list_whatsapp_chats", {"name": "zed"}))["chats"] == []

  @pytest.mark.asyncio
  async def test_search_finds_every_word_latest_first(
    self, connect: ConnectFixture, client: AsyncClient, mocker: MockerFixture, ingest_headers: dict[str, str]
  ) -> None:
    mocker.patch("api.whatsapp.service.SEARCHED_AT_A_TIME", 2)
    await send(
      client,
      ingest_headers,
      message("1", "Boka RESAN till Åre", sent_at="2026-12-01T10:00:00Z"),
      message("2", "Åre är fint", sent_at="2026-12-01T10:01:00Z"),
      message("3", "resan till åre är bokad", chat_id="club", chat_name="Club", sender=None, sent_at="2026-12-01T10:02:00Z"),
    )

    async def search(**arguments: Any) -> tuple[list[tuple[str, str | None]], bool]:
      found = await mcp_call(connect, "search_whatsapp", {"query": "åre resan"} | arguments)
      return [(m["chat"], m["sender"]) for m in found["messages"]], found["more"]

    assert await search() == ([("Club", None), ("Anna", "Anna")], False)
    assert await search(limit=1) == ([("Club", None)], True)
    assert await search(chat_id="anna") == ([("Anna", "Anna")], False)

  @pytest.mark.asyncio
  async def test_the_status_tells_when_the_reader_was_last_heard(self, client: AsyncClient, session: AsyncSession) -> None:
    assert (await client.get("/v1/whatsapp")).json() == {"last_heard_at": None, "messages": 0}

    async def signs_in_as(name: str) -> None:
      token = (await client.post("/v1/ingest-tokens", json={"name": name})).json()["token"]
      await send(client, {"X-Api-Key": token})
      await session.flush()

    await signs_in_as("monitor@laptop")
    assert (await client.get("/v1/whatsapp")).json()["last_heard_at"] is None
    await signs_in_as("whatsapp@laptop")
    assert (await client.get("/v1/whatsapp")).json()["last_heard_at"] is not None

  @pytest.mark.asyncio
  async def test_is_ones_own(
    self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient, ingest_headers: dict[str, str], other_ingest_headers: dict[str, str]
  ) -> None:
    await send(client, ingest_headers, message("1", "Mine"))
    await send(other_client, other_ingest_headers, message("1", "Theirs"))
    assert await texts(connect) == ["Mine"]
    assert (await mcp_call(connect, "search_whatsapp", {"query": "theirs"}))["messages"] == []
    assert [c["messages"] for c in (await mcp_call(connect, "list_whatsapp_chats"))["chats"]] == [1]
    await send(other_client, other_ingest_headers, message("1", None))
    assert await texts(connect) == ["Mine"]
    assert (await other_client.delete("/v1/whatsapp/messages")).status_code == 204
    assert await texts(connect) == ["Mine"]
    assert (await other_client.get("/v1/whatsapp")).json()["messages"] == 0
    assert (await client.post("/v1/whatsapp/messages", json={"messages": []})).status_code == 401
