from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from api.common.utils import utc_now
from api.models.task import Task
from api.models.user import User
from api.postgres import AsyncSession
from api.settings import settings
from api.tasks.repository import TaskRepository
from api.tests.fixtures.database import SaveFixture
from httpx import AsyncClient


class TestTaskReorder:
  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_reorder_updates_positions(self, client: AsyncClient) -> None:
    task_a = (await client.post("/v1/tasks", json={"title": "A"})).json()
    task_b = (await client.post("/v1/tasks", json={"title": "B"})).json()

    resp = await client.patch(
      "/v1/tasks/reorder",
      json=[
        {"id": task_a["id"], "position": 2000},
        {"id": task_b["id"], "position": 1000},
      ],
    )
    assert resp.status_code == 204

    assert (await client.get(f"/v1/tasks/{task_a['id']}")).json()["position"] == 2000
    assert (await client.get(f"/v1/tasks/{task_b['id']}")).json()["position"] == 1000

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_reorder_item_can_carry_status_change(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "A"})).json()

    resp = await client.patch(
      "/v1/tasks/reorder",
      json=[{"id": task["id"], "position": 3000, "status": "in_progress"}],
    )
    assert resp.status_code == 204

    fetched = (await client.get(f"/v1/tasks/{task['id']}")).json()
    assert fetched["position"] == 3000
    assert fetched["status"] == "in_progress"

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_reorder_skips_unknown_ids(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "A"})).json()

    resp = await client.patch(
      "/v1/tasks/reorder",
      json=[
        {"id": str(uuid4()), "position": 500},
        {"id": task["id"], "position": 4000},
      ],
    )
    assert resp.status_code == 204
    assert (await client.get(f"/v1/tasks/{task['id']}")).json()["position"] == 4000


class TestStatusChanges:
  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_dragging_a_task_to_done_completes_it(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "Water plants"})).json()

    await client.patch("/v1/tasks/reorder", json=[{"id": task["id"], "position": 1000, "status": "done"}])

    fetched = (await client.get(f"/v1/tasks/{task['id']}")).json()
    assert fetched["status"] == "done"
    assert fetched["completed_at"] is not None

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_setting_a_routine_done_brings_its_next_occurrence(self, client: AsyncClient) -> None:
    body = {"title": "Take out bins", "is_recurring": True, "rrule_frequency": "weekly", "due_date": "2027-03-01"}
    routine = (await client.post("/v1/tasks", json=body)).json()

    fetched = (await client.patch(f"/v1/tasks/{routine['id']}", json={"status": "done"})).json()
    listed = (await client.get("/v1/tasks", params={"status": "todo"})).json()["items"]

    assert fetched["completed_at"] is not None
    assert [(task["title"], task["due_date"]) for task in listed] == [("Take out bins", "2027-03-08")]

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_moving_a_done_task_back_clears_its_completion(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "Water plants"})).json()
    await client.post(f"/v1/tasks/{task['id']}/complete")

    fetched = (await client.patch(f"/v1/tasks/{task['id']}", json={"status": "in_progress"})).json()

    assert (fetched["status"], fetched["completed_at"]) == ("in_progress", None)


class TestTaskTitle:
  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_a_blank_title_is_turned_away(self, client: AsyncClient) -> None:
    assert (await client.post("/v1/tasks", json={"title": "   "})).status_code == 422
    task = (await client.post("/v1/tasks", json={"title": "  Buy milk "})).json()
    assert task["title"] == "Buy milk"

    assert (await client.patch(f"/v1/tasks/{task['id']}", json={"title": " "})).status_code == 422
    assert (await client.get(f"/v1/tasks/{task['id']}")).json()["title"] == "Buy milk"


class TestTaskBounds:
  @pytest.mark.asyncio
  async def test_what_doesnt_fit_is_turned_away_not_a_500(self, client: AsyncClient) -> None:
    # A tag is String(50); an interval in the millions overflowed the next occurrence's date on completing.
    assert (await client.post("/v1/tasks", json={"title": "t", "tags": ["x" * 51]})).status_code == 422
    assert (await client.post("/v1/tasks", json={"title": "t", "tags": [f"t{i}" for i in range(21)]})).status_code == 422
    assert (await client.post("/v1/tasks", json={"title": "t", "description": "x" * 20_001})).status_code == 422
    assert (await client.post("/v1/tasks", json={"title": "t", "is_recurring": True, "rrule_frequency": "daily", "rrule_interval": 10**9})).status_code == 422
    reorder = [{"id": "00000000-0000-0000-0000-000000000000", "position": i} for i in range(1001)]
    assert (await client.patch("/v1/tasks/reorder", json=reorder)).status_code == 422
    fits = {"title": "t", "tags": ["x" * 50], "is_recurring": True, "rrule_frequency": "weekly", "rrule_interval": 2}
    assert (await client.post("/v1/tasks", json=fits)).status_code == 201


class TestRemovedAreas:
  @pytest.mark.asyncio
  async def test_old_clients_still_get_an_empty_list(self, client: AsyncClient) -> None:
    response = await client.get("/v1/tasks/areas")
    assert response.status_code == 200
    assert response.json() == []

  @pytest.mark.asyncio
  async def test_an_area_sent_by_an_old_client_is_ignored(self, client: AsyncClient) -> None:
    response = await client.post("/v1/tasks", json={"title": "Pack", "area": "Travel", "position": 1.0})
    assert response.status_code == 201
    assert "area" not in response.json()


class TestSoftDeleted:
  @pytest.mark.asyncio
  async def test_a_soft_deleted_record_is_gone_by_id_too(self, client: AsyncClient, user: User, save_fixture: SaveFixture) -> None:
    task = Task(title="Old idea", user_id=user.id, status="todo", position=1.0, deleted_at=utc_now())
    await save_fixture(task)

    assert (await client.get(f"/v1/tasks/{task.id}")).status_code == 404
    assert (await client.patch(f"/v1/tasks/{task.id}", json={"title": "Back?"})).status_code == 404
    assert (await client.delete(f"/v1/tasks/{task.id}")).status_code == 404


class TestTaskRecurrence:
  @pytest.mark.asyncio
  # Whatever the hour, it is another day than the server's in one of these.
  @pytest.mark.parametrize("zone", ["Pacific/Kiritimati", "Etc/GMT+12"])
  async def test_a_routine_without_a_date_goes_by_the_users_day(self, client: AsyncClient, session: AsyncSession, user: User, zone: str) -> None:
    user.timezone = zone
    await session.flush()
    routine = (await client.post("/v1/tasks", json={"title": "Stretch", "is_recurring": True, "rrule_frequency": "daily"})).json()
    following = (await client.post(f"/v1/tasks/{routine['id']}/complete")).json()["next_task"]
    assert following["due_date"] == (datetime.now(ZoneInfo(zone)).date() + timedelta(days=1)).isoformat()

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_monthly_routine_returns_to_its_day_after_a_short_month(self, client: AsyncClient) -> None:
    routine = (await client.post("/v1/tasks", json={"title": "Pay rent", "is_recurring": True, "rrule_frequency": "monthly", "due_date": "2027-01-31"})).json()

    february = (await client.post(f"/v1/tasks/{routine['id']}/complete")).json()["next_task"]
    march = (await client.post(f"/v1/tasks/{february['id']}/complete")).json()["next_task"]
    april = (await client.post(f"/v1/tasks/{march['id']}/complete")).json()["next_task"]

    assert [february["due_date"], march["due_date"], april["due_date"]] == ["2027-02-28", "2027-03-31", "2027-04-30"]

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_monthly_routine_keeps_a_chosen_day(self, client: AsyncClient) -> None:
    routine = (
      await client.post(
        "/v1/tasks",
        json={"title": "Pay rent", "is_recurring": True, "rrule_frequency": "monthly", "rrule_day_of_month": 15, "due_date": "2027-01-31"},
      )
    ).json()

    february = (await client.post(f"/v1/tasks/{routine['id']}/complete")).json()["next_task"]

    assert (february["due_date"], february["rrule_day_of_month"]) == ("2027-02-15", 15)


class TestTaskUndoComplete:
  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_reopens_and_removes_the_spawned_occurrence(self, client: AsyncClient) -> None:
    routine = (
      await client.post("/v1/tasks", json={"title": "Water plants", "is_recurring": True, "rrule_frequency": "weekly", "due_date": "2026-10-07"})
    ).json()
    completed = (await client.post(f"/v1/tasks/{routine['id']}/complete")).json()
    next_id = completed["next_task"]["id"]

    resp = await client.post(f"/v1/tasks/{routine['id']}/undo-complete")

    assert resp.status_code == 200
    assert (resp.json()["status"], resp.json()["completed_at"]) == ("todo", None)
    assert (await client.get(f"/v1/tasks/{next_id}")).status_code == 404

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_undoing_twice_leaves_later_occurrences_alone(self, client: AsyncClient) -> None:
    routine = (
      await client.post("/v1/tasks", json={"title": "Water plants", "is_recurring": True, "rrule_frequency": "daily", "due_date": "2026-10-07"})
    ).json()
    await client.post(f"/v1/tasks/{routine['id']}/complete")
    await client.post(f"/v1/tasks/{routine['id']}/undo-complete")
    respawned = (await client.post(f"/v1/tasks/{routine['id']}/complete")).json()["next_task"]
    await client.post(f"/v1/tasks/{routine['id']}/reopen")

    resp = await client.post(f"/v1/tasks/{routine['id']}/undo-complete")

    assert resp.status_code == 200
    assert (await client.get(f"/v1/tasks/{respawned['id']}")).status_code == 200

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_keeps_an_occurrence_already_done(self, client: AsyncClient) -> None:
    routine = (await client.post("/v1/tasks", json={"title": "Stretch", "is_recurring": True, "rrule_frequency": "daily", "due_date": "2026-10-07"})).json()
    next_task = (await client.post(f"/v1/tasks/{routine['id']}/complete")).json()["next_task"]
    await client.post(f"/v1/tasks/{next_task['id']}/complete")

    await client.post(f"/v1/tasks/{routine['id']}/undo-complete")

    assert (await client.get(f"/v1/tasks/{next_task['id']}")).json()["status"] == "done"

  @pytest.mark.asyncio
  @pytest.mark.keep_session_state
  async def test_works_for_one_off_tasks(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "Call mum"})).json()
    await client.post(f"/v1/tasks/{task['id']}/complete")

    resp = await client.post(f"/v1/tasks/{task['id']}/undo-complete")

    assert resp.json()["status"] == "todo"


A_PNG_BYTES = bytes.fromhex(
  "89504e470d0a1a0a0000000d494844520000000100000001080600000" + "01f15c4890000000a49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082"
)


class TestTaskAttachments:
  @pytest.mark.asyncio
  async def test_upload_get_and_delete_round_trip(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "A"})).json()

    upload = await client.post(
      f"/v1/tasks/{task['id']}/attachments",
      files={"file": ("screenshot.png", A_PNG_BYTES, "image/png")},
    )
    assert upload.status_code == 201
    attachment = upload.json()
    assert attachment["filename"] == "screenshot.png"
    assert attachment["content_type"] == "image/png"
    assert attachment["size_bytes"] == len(A_PNG_BYTES)
    assert Path(settings.FILES_DIR, "task_attachments", attachment["id"]).read_bytes() == A_PNG_BYTES

    fetched_task = (await client.get(f"/v1/tasks/{task['id']}")).json()
    assert [a["id"] for a in fetched_task["attachments"]] == [attachment["id"]]

    file_resp = await client.get(f"/v1/tasks/{task['id']}/attachments/{attachment['id']}/file")
    assert file_resp.status_code == 200
    assert file_resp.headers["content-type"] == "image/png"
    assert file_resp.content == A_PNG_BYTES

    delete_resp = await client.delete(f"/v1/tasks/{task['id']}/attachments/{attachment['id']}")
    assert delete_resp.status_code == 204
    assert not Path(settings.FILES_DIR, "task_attachments", attachment["id"]).exists()

    fetched_task = (await client.get(f"/v1/tasks/{task['id']}")).json()
    assert fetched_task["attachments"] == []

  @pytest.mark.asyncio
  async def test_upload_rejects_non_image(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "A"})).json()

    resp = await client.post(
      f"/v1/tasks/{task['id']}/attachments",
      files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert resp.status_code == 400

  @pytest.mark.asyncio
  async def test_upload_to_missing_task_404s(self, client: AsyncClient) -> None:
    resp = await client.post(
      f"/v1/tasks/{uuid4()}/attachments",
      files={"file": ("screenshot.png", A_PNG_BYTES, "image/png")},
    )
    assert resp.status_code == 404

  @pytest.mark.asyncio
  async def test_deleting_task_removes_attachment_file(self, client: AsyncClient) -> None:
    task = (await client.post("/v1/tasks", json={"title": "A"})).json()
    upload = (
      await client.post(
        f"/v1/tasks/{task['id']}/attachments",
        files={"file": ("screenshot.png", A_PNG_BYTES, "image/png")},
      )
    ).json()

    delete_resp = await client.delete(f"/v1/tasks/{task['id']}")
    assert delete_resp.status_code == 204
    assert not Path(settings.FILES_DIR, "task_attachments", upload["id"]).exists()

  @pytest.mark.asyncio
  async def test_a_completed_routine_can_be_deleted_and_its_next_task_stays(self, client: AsyncClient) -> None:
    routine = (await client.post("/v1/tasks", json={"title": "Stretch", "is_recurring": True, "rrule_frequency": "daily"})).json()
    await client.post(f"/v1/tasks/{routine['id']}/complete")
    [following] = [t for t in (await client.get("/v1/tasks")).json()["items"] if t["parent_task_id"] == routine["id"]]

    assert (await client.delete(f"/v1/tasks/{routine['id']}")).status_code == 204

    assert (await client.get(f"/v1/tasks/{routine['id']}")).status_code == 404
    kept = (await client.get(f"/v1/tasks/{following['id']}")).json()
    assert (kept["title"], kept["parent_task_id"]) == ("Stretch", None)

  @pytest.mark.asyncio
  async def test_a_failed_delete_keeps_the_attachments(self, client: AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    task = (await client.post("/v1/tasks", json={"title": "A"})).json()
    upload = (await client.post(f"/v1/tasks/{task['id']}/attachments", files={"file": ("screenshot.png", A_PNG_BYTES, "image/png")})).json()

    async def refuse(*_: object, **__: object) -> None:
      raise RuntimeError("the database said no")

    with monkeypatch.context() as patch, pytest.raises(RuntimeError):
      patch.setattr(TaskRepository, "delete", refuse)
      await client.delete(f"/v1/tasks/{task['id']}")

    assert Path(settings.FILES_DIR, "task_attachments", upload["id"]).exists()
