from datetime import timedelta
from typing import Any

import pytest
from api.common.utils import utc_now
from api.models.whatsapp_message import WhatsAppMessage
from api.postgres import AsyncSession
from api.tests.fixtures.mcp import ConnectFixture, mcp_call
from api.whatsapp.repository import WhatsAppRepository
from api.whatsapp.service import KEPT_FOR
from httpx import AsyncClient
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
  async def test_the_text_is_encrypted_at_rest(self, client: AsyncClient, session: AsyncSession, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, message("1", "A secret"))
    assert "secret" not in (await session.execute(select(WhatsAppMessage.encrypted_text))).scalar_one()

  @pytest.mark.asyncio
  async def test_messages_go_two_weeks_after_they_came_in(
    self, connect: ConnectFixture, client: AsyncClient, session: AsyncSession, ingest_headers: dict[str, str]
  ) -> None:
    await send(client, ingest_headers, message("old", "Old"), message("new", "New"))
    came_in = utc_now() - KEPT_FOR - timedelta(minutes=1)
    await session.execute(update(WhatsAppMessage).where(WhatsAppMessage.message_id == "old").values(created_at=came_in))
    await send(client, ingest_headers, message("old", "Old, edited"))
    assert await texts(connect) == ["New"]
    assert await WhatsAppRepository.from_session(session).remove_older_than(utc_now() - KEPT_FOR) == 1
    assert (await client.get("/v1/whatsapp")).json()["messages"] == 1

  @pytest.mark.asyncio
  async def test_a_long_chat_comes_in_parts(self, connect: ConnectFixture, client: AsyncClient, ingest_headers: dict[str, str]) -> None:
    await send(client, ingest_headers, *(message(str(n), str(n), sent_at=f"2026-12-01T10:{n // 60:02}:{n % 60:02}Z") for n in range(201)))
    first = await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna"})
    assert (len(first["messages"]), first["next_offset"]) == (200, 200)
    rest = await mcp_call(connect, "read_whatsapp_chat", {"chat_id": "anna", "offset": 200})
    assert ([m["text"] for m in rest["messages"]], rest["next_offset"]) == (["200"], None)

  @pytest.mark.asyncio
  async def test_the_status_tells_when_the_reader_was_last_heard(self, client: AsyncClient, session: AsyncSession) -> None:
    assert (await client.get("/v1/whatsapp")).json() == {"last_heard_at": None, "messages": 0, "kept_for_days": 14}
    token = (await client.post("/v1/ingest-tokens", json={"name": "whatsapp"})).json()["token"]
    await send(client, {"X-Api-Key": token})
    await session.flush()
    assert (await client.get("/v1/whatsapp")).json()["last_heard_at"] is not None

  @pytest.mark.asyncio
  async def test_is_ones_own(
    self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient, ingest_headers: dict[str, str], other_ingest_headers: dict[str, str]
  ) -> None:
    await send(client, ingest_headers, message("1", "Mine"))
    await send(other_client, other_ingest_headers, message("1", "Theirs"))
    assert await texts(connect) == ["Mine"]
    assert (await other_client.delete("/v1/whatsapp/messages")).status_code == 204
    assert await texts(connect) == ["Mine"]
    assert (await other_client.get("/v1/whatsapp")).json()["messages"] == 0
    assert (await client.post("/v1/whatsapp/messages", json={"messages": []})).status_code == 401
