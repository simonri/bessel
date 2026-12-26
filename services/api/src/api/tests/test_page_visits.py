from datetime import timedelta

import pytest
from api.mcp.dates import today_for
from api.models.page_visit import PageVisit
from api.models.user import User
from api.tests.fixtures.database import SaveFixture
from api.tests.fixtures.mcp import ConnectFixture, mcp_call
from httpx import AsyncClient


async def visit(client: AsyncClient, page: str) -> int:
  return (await client.post("/v1/page-visits", json={"page": page})).status_code


class TestPageVisits:
  @pytest.mark.asyncio
  async def test_are_counted_per_day_and_read_back(self, connect: ConnectFixture, client: AsyncClient, user: User, save_fixture: SaveFixture) -> None:
    today = today_for(user)
    for days_ago, page, visits in ((1, "tasks", 4), (59, "life", 1), (60, "recipes", 9)):
      await save_fixture(PageVisit(user_id=user.id, day=today - timedelta(days=days_ago), page=page, visits=visits))

    assert [await visit(client, page) for page in ("tasks", "tasks", "life")] == [204, 204, 204]

    use = (await client.get("/v1/page-visits")).json()
    assert use["counted_since"] == (today - timedelta(days=60)).isoformat()
    assert [(p["page"], p["last_day"], p["days"], p["visits"]) for p in use["pages"]] == [
      ("tasks", today.isoformat(), 2, 6),
      ("life", today.isoformat(), 2, 2),
      ("recipes", (today - timedelta(days=60)).isoformat(), 0, 0),
    ]
    assert await mcp_call(connect, "get_page_use") == use

  @pytest.mark.asyncio
  async def test_are_ones_own(self, client: AsyncClient, other_client: AsyncClient) -> None:
    await visit(client, "tasks")
    assert (await other_client.get("/v1/page-visits")).json() == {"counted_since": None, "pages": []}
    await visit(other_client, "tasks")
    assert (await client.get("/v1/page-visits")).json()["pages"][0]["visits"] == 1

  @pytest.mark.asyncio
  @pytest.mark.parametrize("page", ["", "a b", "/tasks?id=1", "x" * 41])
  async def test_take_only_the_name_of_a_page(self, client: AsyncClient, page: str) -> None:
    assert await visit(client, page) == 422
