from datetime import timedelta

import pytest
from api.common.utils import utc_now
from api.models.mood import MoodMark
from api.postgres import AsyncSession
from api.tests.fixtures.mcp import ConnectFixture, mcp_call
from httpx import AsyncClient
from sqlalchemy import update


class TestMoods:
  @pytest.mark.asyncio
  async def test_is_marked_explained_and_taken_back(self, connect: ConnectFixture, client: AsyncClient) -> None:
    tired = (await client.post("/v1/moods", json={"mood": "tired"})).json()
    stressed = (await client.post("/v1/moods", json={"mood": "stressed"})).json()
    await client.patch(f"/v1/moods/{tired['id']}", json={"why": " Slept badly "})
    assert (await client.delete(f"/v1/moods/{stressed['id']}")).status_code == 204

    [mark] = (await client.get("/v1/moods")).json()["moods"]
    assert (mark["mood"], mark["why"]) == ("tired", "Slept badly")
    assert [m["mood"] for m in (await mcp_call(connect, "get_moods"))["moods"]] == ["tired"]

  @pytest.mark.asyncio
  async def test_only_goes_back_as_far_as_asked(self, connect: ConnectFixture, client: AsyncClient, session: AsyncSession) -> None:
    await client.post("/v1/moods", json={"mood": "low"})
    await session.execute(update(MoodMark).values(created_at=utc_now() - timedelta(hours=30)))
    assert (await client.get("/v1/moods")).json()["moods"] == []
    assert len((await client.get("/v1/moods", params={"hours": 48})).json()["moods"]) == 1
    assert (await mcp_call(connect, "get_moods", {"days": 1}))["moods"] == []

  @pytest.mark.asyncio
  async def test_is_ones_own(self, connect: ConnectFixture, client: AsyncClient, other_client: AsyncClient) -> None:
    mark = (await client.post("/v1/moods", json={"mood": "low"})).json()
    assert (await other_client.get("/v1/moods")).json()["moods"] == []
    assert (await other_client.patch(f"/v1/moods/{mark['id']}", json={"why": "x"})).status_code == 404
    assert (await other_client.delete(f"/v1/moods/{mark['id']}")).status_code == 404
    assert (await mcp_call(connect, "get_moods", token="token-b"))["moods"] == []
    assert len((await client.get("/v1/moods")).json()["moods"]) == 1
