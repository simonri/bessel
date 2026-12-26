from datetime import datetime, timedelta

import pytest
from api.assistant_notes import repository
from api.assistant_notes.repository import AssistantNoteRepository
from api.common.utils import utc_now
from api.models.user import User
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession


class TestListAssistantNotes:
  @pytest.mark.asyncio
  async def test_none_saved_is_an_empty_list(self, client: AsyncClient) -> None:
    resp = await client.get("/v1/assistant-notes")

    assert resp.status_code == 200
    assert resp.json() == {"notes": []}

  @pytest.mark.asyncio
  async def test_lists_the_users_notes_most_recently_updated_first(self, client: AsyncClient, session: AsyncSession, user: User, other_user: User) -> None:
    repo = AssistantNoteRepository.from_session(session)
    newer = await repo.save(user.id, "morgonrapport", "Sömnsteg 1")
    older = await repo.save(user.id, "kvallsrapport", "Gym: 3 dagar")
    older.modified_at = utc_now() - timedelta(days=2)
    newer.modified_at = utc_now() - timedelta(hours=1)
    await repo.save(other_user.id, "morgonrapport", "someone else")
    gone = await repo.save(user.id, "old", "forgotten")
    gone.deleted_at = utc_now()
    await session.flush()

    notes = (await client.get("/v1/assistant-notes")).json()["notes"]

    assert [(n["key"], n["content"]) for n in notes] == [
      ("morgonrapport", "Sömnsteg 1"),
      ("kvallsrapport", "Gym: 3 dagar"),
    ]
    assert notes[0]["updated_at"] > notes[1]["updated_at"]

  @pytest.mark.asyncio
  async def test_a_never_updated_note_dates_from_when_it_was_saved(self, client: AsyncClient, session: AsyncSession, user: User) -> None:
    note = await AssistantNoteRepository.from_session(session).save(user.id, "morgonrapport", "x")
    note.modified_at = None
    await session.flush()

    notes = (await client.get("/v1/assistant-notes")).json()["notes"]

    assert notes[0]["updated_at"] is not None


class TestVersions:
  @staticmethod
  async def _contents(client: AsyncClient, key: str = "rules") -> list[str]:
    return [v["content"] for v in (await client.get(f"/v1/assistant-notes/{key}/versions")).json()["versions"]]

  @pytest.mark.asyncio
  async def test_each_change_keeps_what_was_there_newest_first(self, client: AsyncClient, session: AsyncSession, user: User) -> None:
    notes = AssistantNoteRepository.from_session(session)
    first = await notes.save(user.id, "rules", "one")
    written = first.created_at
    assert await self._contents(client) == []

    await notes.save(user.id, "rules", "two")
    await notes.save(user.id, "rules", "two")
    await notes.save(user.id, "rules", "three")
    await notes.save(user.id, "other", "separate")

    versions = (await client.get("/v1/assistant-notes/rules/versions")).json()["versions"]
    assert [v["content"] for v in versions] == ["two", "one"]
    assert datetime.fromisoformat(versions[1]["saved_at"]) == written
    assert await self._contents(client, "other") == []

  @pytest.mark.asyncio
  async def test_restoring_brings_it_back_and_keeps_what_it_replaced(self, client: AsyncClient, session: AsyncSession, user: User) -> None:
    notes = AssistantNoteRepository.from_session(session)
    await notes.save(user.id, "rules", "the whole rulebook")
    await notes.save(user.id, "rules", "oops")
    [version] = (await client.get("/v1/assistant-notes/rules/versions")).json()["versions"]

    resp = await client.post(f"/v1/assistant-notes/rules/versions/{version['id']}/restore")

    assert (resp.status_code, resp.json()["content"]) == (200, "the whole rulebook")
    assert [n["content"] for n in (await client.get("/v1/assistant-notes")).json()["notes"]] == ["the whole rulebook"]
    assert await self._contents(client) == ["oops", "the whole rulebook"]

  @pytest.mark.asyncio
  async def test_only_the_latest_are_kept_per_note(self, client: AsyncClient, session: AsyncSession, user: User, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(repository, "VERSIONS_KEPT", 2)
    notes = AssistantNoteRepository.from_session(session)
    for content in ("a", "b"):
      await notes.save(user.id, "other", content)
    for content in ("1", "2", "3", "4"):
      await notes.save(user.id, "rules", content)

    assert await self._contents(client) == ["3", "2"]
    assert await self._contents(client, "other") == ["a"]

  @pytest.mark.asyncio
  async def test_unknown_notes_and_versions_are_not_found(self, client: AsyncClient, session: AsyncSession, user: User) -> None:
    notes = AssistantNoteRepository.from_session(session)
    for key in ("rules", "other"):
      await notes.save(user.id, key, "one")
      await notes.save(user.id, key, "two")
    [others] = (await client.get("/v1/assistant-notes/other/versions")).json()["versions"]

    assert (await client.get("/v1/assistant-notes/missing/versions")).status_code == 404
    assert (await client.post(f"/v1/assistant-notes/rules/versions/{others['id']}/restore")).status_code == 404
