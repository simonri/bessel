"""Cross-user isolation: user A's data must never be visible to, or changeable by, user B.

`client` acts as user A and `other_client` as user B. Every test creates data
as A, then checks B can't read it, can't touch it by id, and can't change it
through any write. TestCoverage fails when an API route isn't covered here.
"""

import base64
import io
import json
import zipfile
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from api.app import app
from api.assistant_notes.repository import AssistantNoteRepository
from api.avanza.repository import ImportedTradeRepository
from api.common.encryption import encrypt
from api.common.utils import utc_now
from api.models.bank_account import BankAccount
from api.models.bank_connection import BankConnection, BankConnectionAccount
from api.models.calendar import Calendar
from api.models.calendar_account import CalendarAccount, CalendarProvider
from api.models.calendar_event import CalendarEvent
from api.models.category import Category
from api.models.contact import Contact, ContactMethod, ContactMethodKind, ContactSource
from api.models.goal import Reflection
from api.models.mail import FolderRole, MailAccount, MailFolder, MailMessage, MailPlacement, MailProvider
from api.models.memory_fact import MemoryFact, MemoryKind, MemoryStatus
from api.models.security import AssetType, Security
from api.models.trade import Trade, TradeType
from api.models.transaction import Transaction, TransactionDirection
from api.models.user import User
from api.postgres import AsyncSession
from api.redis import create_redis, get_redis
from api.settings import settings
from api.tests.fixtures.base import TEST_USER_INFO
from api.tests.fixtures.database import SaveFixture
from cryptography.fernet import Fernet
from dateutil.relativedelta import relativedelta
from httpx import AsyncClient
from sqlalchemy import select

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
DAY_START = 1705276800  # 2024-01-15 00:00:00 UTC
DAY_END = DAY_START + 86400
SOURCE = "shared-hostname"

# Every (METHOD, path) of the public API, as audited by the tests below.
AUDITED: set[str] = {
  # Connecting (detect, google, icloud) as someone else is tested in test_mail.py, beside the made-up mail servers.
  "DELETE /v1/mail/accounts/{account_id}",
  "GET /v1/mail/accounts",
  "GET /v1/mail/google/authorize",
  "GET /v1/mail/messages/{message_id}/attachments/{number}",
  "GET /v1/mail/threads",
  "GET /v1/mail/threads/{thread_id}",
  "PATCH /v1/mail/threads/{thread_id}",
  "POST /v1/mail/check",
  "POST /v1/mail/detect",
  "POST /v1/mail/google/callback",
  "POST /v1/mail/icloud",
  "POST /v1/mail/older",
  "POST /v1/mail/search",
  "PUT /v1/mail/settings",
  # In test_mail_actions.py.
  "DELETE /v1/mail/files/{file_id}",
  "DELETE /v1/mail/outgoing/{outgoing_id}",
  "GET /v1/mail/outgoing",
  "GET /v1/mail/people",
  "POST /v1/mail/files",
  "POST /v1/mail/outgoing",
  "POST /v1/mail/put-back",
  "POST /v1/mail/threads/{thread_id}/move",
  "POST /v1/activity/batch",
  "GET /v1/activity/daily",
  "GET /v1/activity/intraday",
  "GET /v1/activity/sources",
  "GET /v1/activity/summary",
  "GET /v1/agent-usage/daily",
  "GET /v1/assistant-notes",
  "GET /v1/assistant-notes/{key}/versions",
  "POST /v1/assistant-notes/{key}/versions/{version_id}/restore",
  "GET /v1/memory/facts",
  "PATCH /v1/memory/facts/{fact_id}",
  "DELETE /v1/memory/facts/{fact_id}",
  "GET /v1/memory/events",
  "POST /v1/memory/events",
  "DELETE /v1/memory/events/{event_id}",
  "GET /v1/memory/changes",
  "POST /v1/memory/changes/{change_id}/undo",
  "GET /v1/whatsapp",
  "POST /v1/whatsapp/messages",
  "DELETE /v1/whatsapp/messages",
  "GET /v1/moods",
  "POST /v1/moods",
  "PATCH /v1/moods/{mood_id}",
  "DELETE /v1/moods/{mood_id}",
  "GET /v1/questions",
  # Page visits are in test_page_visits.py.
  "GET /v1/page-visits",
  "POST /v1/page-visits",
  # The briefing is in test_briefing.py.
  "GET /v1/briefing",
  "PATCH /v1/briefing/{briefing_id}/items/{item_id}",
  # Prepared work is in test_prepared_work.py.
  "GET /v1/prepared",
  "POST /v1/prepared/{work_id}/approve",
  "PATCH /v1/prepared/{work_id}",
  # Subscriptions are in test_subscriptions.py.
  "GET /v1/subscriptions",
  "POST /v1/subscriptions",
  "PATCH /v1/subscriptions/{subscription_id}",
  "POST /v1/subscriptions/{subscription_id}/undo",
  "POST /v1/subscriptions/{subscription_id}/restore",
  "DELETE /v1/subscriptions/{subscription_id}",
  # What the user wonders is in test_lookups.py.
  "GET /v1/lookups",
  "GET /v1/lookups/closed",
  "POST /v1/lookups",
  "POST /v1/lookups/{lookup_id}/follow-up",
  "PATCH /v1/lookups/{lookup_id}",
  "POST /v1/lookups/{lookup_id}/task",
  "POST /v1/questions/{question_id}/answer",
  "POST /v1/questions/{question_id}/reopen",
  "POST /v1/questions/{question_id}/skip",
  "GET /v1/focus",
  "PATCH /v1/focus/{focus_id}",
  "GET /v1/memory/people",
  "GET /v1/memory/people/{person_id}",
  "PATCH /v1/memory/people/{person_id}",
  "DELETE /v1/memory/people/{person_id}",
  "GET /v1/agent-usage/status",
  "POST /v1/agent-usage/sync",
  # Avanza's are in test_avanza.py::TestIsolation.
  "GET /v1/avanza",
  "PATCH /v1/avanza/accounts/{account_id}",
  "POST /v1/avanza/import",
  "POST /v1/avanza/sync-failed",
  "DELETE /v1/avanza",
  # Montrose's are in test_montrose.py::TestIsolation.
  "GET /v1/montrose",
  "POST /v1/montrose/callback",
  "PATCH /v1/montrose/accounts/{account_id}",
  "POST /v1/montrose/sync",
  "DELETE /v1/montrose",
  "GET /v1/bank-accounts",
  "POST /v1/bank-accounts",
  "DELETE /v1/bank-accounts/{bank_account_id}",
  "GET /v1/bank-accounts/{bank_account_id}",
  "PATCH /v1/bank-accounts/{bank_account_id}",
  "GET /v1/bank-connections",
  "POST /v1/bank-connections/callback",
  "PATCH /v1/bank-connections/accounts/{account_id}",
  "DELETE /v1/bank-connections/{connection_id}",
  "POST /v1/bank-connections/{connection_id}/sync",
  "GET /v1/calendars/accounts",
  "DELETE /v1/calendars/accounts/{account_id}",
  "POST /v1/calendars/accounts/{account_id}/sync",
  "GET /v1/calendars/events",
  "PATCH /v1/calendars/{calendar_id}",
  "POST /v1/calendars/{calendar_id}/events",
  "PATCH /v1/calendars/events/{event_id}",
  "DELETE /v1/calendars/events/{event_id}",
  "PUT /v1/calendars/events/{event_id}/response",
  "POST /v1/calendars/google/callback",
  "GET /v1/categories",
  "GET /v1/recurring",
  "POST /v1/recurring/reviews",
  "PATCH /v1/recurring/reviews/{review_id}",
  "DELETE /v1/recurring/reviews/{review_id}",
  "GET /v1/counters",
  "POST /v1/counters",
  "DELETE /v1/counters/{counter_id}",
  "PATCH /v1/counters/{counter_id}",
  "GET /v1/counters/{counter_id}/resets",
  "POST /v1/counters/{counter_id}/resets",
  "DELETE /v1/counters/{counter_id}/resets/{reset_id}",
  "GET /v1/time/projects",
  "POST /v1/time/projects",
  "PATCH /v1/time/projects/{project_id}",
  "GET /v1/time/entries",
  "POST /v1/time/entries",
  "PATCH /v1/time/entries/{entry_id}",
  "DELETE /v1/time/entries/{entry_id}",
  "GET /v1/time/summary",
  "GET /v1/devices",
  "DELETE /v1/devices/{device_id}",
  "PATCH /v1/devices/{device_id}",
  "POST /v1/healthkit/daily-metrics/sync",
  "GET /v1/healthkit/summary",
  "GET /v1/gym/exercises",
  "PUT /v1/gym/exercises/{exercise_id}",
  "DELETE /v1/gym/exercises/{exercise_id}",
  "GET /v1/gym/exercises/{exercise_id}/sets",
  "PUT /v1/gym/exercises/{exercise_id}/sets/{performed_on}",
  "DELETE /v1/gym/exercises/{exercise_id}/sets/{performed_on}",
  "GET /v1/healthkit/sleep",
  "GET /v1/healthkit/sleep/daily",
  "GET /v1/healthkit/sleep/summary",
  "POST /v1/healthkit/sleep/sync",
  "GET /v1/healthkit/workouts",
  "POST /v1/healthkit/workouts/sync",
  "GET /v1/ingest-tokens",
  "POST /v1/ingest-tokens",
  "DELETE /v1/ingest-tokens/{token_id}",
  "GET /v1/investments/holdings",
  "GET /v1/investments/trades",
  "POST /v1/klarna/import",
  "POST /v1/klarna/import-responses",
  "GET /v1/klarna/needs",
  "GET /v1/location-history/day",
  "POST /v1/location-history/import",
  "GET /v1/location-history/summary",
  "GET /v1/notifications",
  "POST /v1/notifications",
  "POST /v1/notifications/read-all",
  "POST /v1/notifications/{notification_id}/read",
  "GET /v1/goals",
  "GET /v1/goals/scoreboard",
  "POST /v1/goals",
  "PATCH /v1/goals/{goal_id}",
  "DELETE /v1/goals/{goal_id}",
  "POST /v1/goals/{goal_id}/checkins",
  "GET /v1/goals/plan",
  "PUT /v1/goals/plan",
  "GET /v1/goals/typical-day",
  "GET /v1/goals/reflections",
  "PUT /v1/goals/reflections/{reflection_id}",
  "GET /v1/places",
  "POST /v1/places",
  "DELETE /v1/places/{place_id}",
  "GET /v1/places/{place_id}",
  "PATCH /v1/places/{place_id}",
  "GET /v1/projects",
  "POST /v1/projects",
  "DELETE /v1/projects/{project_id}",
  "PATCH /v1/projects/{project_id}",
  "PUT /v1/projects/{project_id}/location",
  "GET /v1/recipes",
  "POST /v1/recipes",
  "DELETE /v1/recipes/{recipe_id}",
  "GET /v1/recipes/{recipe_id}",
  "PATCH /v1/recipes/{recipe_id}",
  "GET /v1/contacts",
  "GET /v1/contacts/sources",
  "POST /v1/contacts/sync",
  "GET /v1/contacts/{contact_id}",
  "POST /v1/contacts",
  "PATCH /v1/contacts/{contact_id}",
  "DELETE /v1/contacts/{contact_id}",
  "POST /v1/contacts/sources/{source_id}/authorize",
  "GET /v1/contacts/reminders",
  "PUT /v1/contacts/{contact_id}/photo",
  "PUT /v1/contacts/{contact_id}/tags",
  "GET /v1/contacts/follow-ups",
  "GET /v1/contacts/brief",
  "GET /v1/contacts/{contact_id}/interactions",
  "POST /v1/contacts/{contact_id}/interactions",
  "DELETE /v1/contacts/{contact_id}/interactions/{interaction_id}",
  "POST /v1/contacts/{contact_id}/dismissals",
  "GET /v1/recipes/{recipe_id}/cooks",
  "PUT /v1/recipes/{recipe_id}/cooks/{cooked_on}",
  "DELETE /v1/recipes/{recipe_id}/cooks/{cooked_on}",
  "GET /v1/search",
  "GET /v1/tasks",
  "POST /v1/tasks",
  "PATCH /v1/tasks/reorder",
  "DELETE /v1/tasks/{task_id}",
  "GET /v1/tasks/{task_id}",
  "PATCH /v1/tasks/{task_id}",
  "POST /v1/tasks/{task_id}/attachments",
  "DELETE /v1/tasks/{task_id}/attachments/{attachment_id}",
  "GET /v1/tasks/{task_id}/attachments/{attachment_id}/file",
  "POST /v1/tasks/{task_id}/complete",
  "POST /v1/tasks/{task_id}/reopen",
  "POST /v1/tasks/{task_id}/undo-complete",
  "GET /v1/timeline",
  "GET /v1/days/periods",
  "DELETE /v1/transactions",
  "GET /v1/transactions",
  "GET /v1/transactions/export",
  "GET /v1/transactions/export/receipts",
  "PATCH /v1/transactions/bulk",
  "POST /v1/transactions/categorize-by-description",
  "POST /v1/transactions/import",
  "GET /v1/transactions/monthly-flow",
  "GET /v1/transactions/spending-by-category",
  "GET /v1/transactions/summary",
  "GET /v1/transactions/tags",
  "POST /v1/transactions/tags",
  "POST /v1/transactions/review",
  "GET /v1/bank-accounts/overview",
  "GET /v1/bank-accounts/net-worth",
  "GET /v1/transactions/{transaction_id}/documents",
  "POST /v1/transactions/{transaction_id}/documents",
  "DELETE /v1/transactions/{transaction_id}/documents/{document_id}",
  "GET /v1/documents/{document_id}/file",
  "GET /v1/documents/{document_id}/pages/{page}",
  "GET /v1/documents/{document_id}/thumbnail",
  "GET /v1/investments/accounts",
  "GET /v1/investments/performance",
  "GET /v1/investments/allocation",
  "GET /v1/categories/rules",
  "POST /v1/categories/rules",
  "DELETE /v1/categories/rules/{rule_id}",
  "PATCH /v1/categories/rules/{rule_id}",
  "POST /v1/categories/rules/preview",
  "POST /v1/categories",
  "PATCH /v1/categories/{category_id}",
  "DELETE /v1/categories/{category_id}",
  "PATCH /v1/transactions/{transaction_id}",
  "DELETE /v1/transactions/{transaction_id}/transfer",
  "PUT /v1/transactions/{transaction_id}/name",
  "POST /v1/transactions/names",
}


# Routes that hold no per-user data, or only create data for the caller.
EXEMPT: dict[str, str] = {
  "GET /healthz": "Liveness probe, no data",
  "GET /v1/auth/me": "Returns only the caller",
  "PATCH /v1/auth/me": "Updates only the caller",
  "GET /v1/weather": "Public weather data, no user data",
  "GET /v1/mcp-connector": "The server's public connector address, no user data",
  "GET /v1/investments/crypto/price/{coin_id}": "Public price data, no user data",
  "GET /v1/places/search": "External Google Places lookup, no stored data",
  "GET /v1/addresses/suggestions": "External Google Places lookup, no stored data",
  "GET /v1/addresses/{place_id}": "External Google Places lookup, no stored data",
  "POST /v1/recipes/import": "Structures the posted text with an LLM; reads and stores nothing",
  "POST /v1/client-diagnostics": "Logs the caller's own crash reports; reads and stores nothing",
  "POST /v1/calendars/google/authorize": "Starts the caller's own connection flow",
  "POST /v1/bank-connections/authorize": "Starts the caller's own connection flow",
  "POST /v1/montrose/authorize": "Starts the caller's own connection flow",
  "POST /v1/calendars/icloud": "Creates an account for the caller only",
}


def _ids(items: list[dict[str, Any]]) -> set[str]:
  return {item["id"] for item in items}


async def _create(client: AsyncClient, path: str, body: dict[str, Any]) -> dict[str, Any]:
  resp = await client.post(path, json=body)
  assert resp.status_code in (200, 201), resp.text
  return resp.json()


class TestCoverage:
  def test_every_route_is_audited_or_exempt(self) -> None:
    routes = {f"{method.upper()} {path}" for path, ops in app.openapi()["paths"].items() for method in ops}
    unaudited = sorted(routes - AUDITED - EXEMPT.keys())
    assert not unaudited, (
      f"Routes without a cross-user isolation test: {unaudited}. Add a test to test_isolation.py and list the route in AUDITED, "
      + "or add it to EXEMPT with a reason if it holds no per-user data."
    )

  def test_no_stale_entries(self) -> None:
    routes = {f"{method.upper()} {path}" for path, ops in app.openapi()["paths"].items() for method in ops}
    stale = sorted((AUDITED | EXEMPT.keys()) - routes)
    assert not stale, f"Listed routes that no longer exist: {stale}"


class TestTasks:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_tasks(self, client: AsyncClient, other_client: AsyncClient) -> None:
    task = await _create(client, "/v1/tasks", {"title": "A's secret task", "position": 1.0})

    assert (await other_client.get("/v1/tasks")).json()["items"] == []
    assert (await other_client.get(f"/v1/tasks/{task['id']}")).status_code == 404
    assert (await other_client.patch(f"/v1/tasks/{task['id']}", json={"title": "pwned"})).status_code == 404
    assert (await other_client.post(f"/v1/tasks/{task['id']}/complete")).status_code == 404
    assert (await other_client.post(f"/v1/tasks/{task['id']}/reopen")).status_code == 404
    assert (await other_client.post(f"/v1/tasks/{task['id']}/undo-complete")).status_code == 404
    await other_client.patch("/v1/tasks/reorder", json=[{"id": task["id"], "position": 99.0, "status": "done"}])
    assert (await other_client.delete(f"/v1/tasks/{task['id']}")).status_code == 404

    after = (await client.get(f"/v1/tasks/{task['id']}")).json()
    assert after["title"] == "A's secret task"
    assert after["position"] == 1.0
    assert after["status"] == "todo"

  @pytest.mark.asyncio
  async def test_other_user_cannot_touch_attachments(self, client: AsyncClient, other_client: AsyncClient) -> None:
    task = await _create(client, "/v1/tasks", {"title": "with image"})
    resp = await client.post(f"/v1/tasks/{task['id']}/attachments", files={"file": ("a.png", PNG_BYTES, "image/png")})
    assert resp.status_code == 201, resp.text
    attachment = resp.json()
    file_path = f"/v1/tasks/{task['id']}/attachments/{attachment['id']}/file"

    assert (await other_client.get(file_path)).status_code == 404
    assert (await other_client.delete(f"/v1/tasks/{task['id']}/attachments/{attachment['id']}")).status_code == 404
    upload = await other_client.post(f"/v1/tasks/{task['id']}/attachments", files={"file": ("b.png", PNG_BYTES, "image/png")})
    assert upload.status_code == 404

    own = await client.get(file_path)
    assert own.status_code == 200
    assert own.content == PNG_BYTES


class TestProjects:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_projects(self, client: AsyncClient, other_client: AsyncClient) -> None:
    project = await _create(client, "/v1/projects", {"name": "A project"})

    assert (await other_client.get("/v1/projects")).json() == []
    assert (await other_client.patch(f"/v1/projects/{project['id']}", json={"name": "pwned"})).status_code == 404
    location = await other_client.put(f"/v1/projects/{project['id']}/location", json={"path": "/tmp/x"}, headers={"X-Device-Id": "dev-b"})
    assert location.status_code == 404
    assert (await other_client.delete(f"/v1/projects/{project['id']}")).status_code == 404

    assert [p["name"] for p in (await client.get("/v1/projects")).json()] == ["A project"]


class TestPlaces:
  @pytest.mark.asyncio
  async def test_other_user_cannot_see_or_change_goals(self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User) -> None:
    goal = await _create(client, "/v1/goals", {"title": "A's private goal", "metric": "manual", "target": 3, "sensitivity": "private"})
    await client.post(f"/v1/goals/{goal['id']}/checkins", json={"day": "2026-11-02"})

    assert (await other_client.get("/v1/goals")).json() == []
    assert (await other_client.get("/v1/goals/scoreboard")).json()["goals"] == []
    assert (await other_client.patch(f"/v1/goals/{goal['id']}", json={"title": "pwned"})).status_code == 404
    assert (await other_client.post(f"/v1/goals/{goal['id']}/checkins", json={"day": "2026-11-02"})).status_code == 404
    assert (await other_client.delete(f"/v1/goals/{goal['id']}")).status_code == 404

    await client.put("/v1/goals/plan", json={"anti_vision": "A's private words"})
    assert (await other_client.get("/v1/goals/plan")).json()["anti_vision"] is None
    await other_client.put("/v1/goals/plan", json={"vision": "B's"})
    assert (await client.get("/v1/goals/plan")).json() == {**(await client.get("/v1/goals/plan")).json(), "anti_vision": "A's private words", "vision": None}
    assert (await other_client.get("/v1/goals/typical-day", params={"weekday": 0})).json()["days"] == 0

    question = Reflection(user_id=user.id, question="What are you avoiding?", asked_at=datetime.now(UTC), context={})
    await save_fixture(question)
    assert (await other_client.get("/v1/goals/reflections")).json() == []
    assert (await other_client.put(f"/v1/goals/reflections/{question.id}", json={"answer": "pwned"})).status_code == 404
    assert (await client.get("/v1/goals/reflections")).json()[0]["answer"] is None

    [mine] = (await client.get("/v1/goals/scoreboard")).json()["goals"]
    assert (mine["goal"]["title"], mine["current"]["value"] >= 0) == ("A's private goal", True)

  @pytest.mark.asyncio
  async def test_saving_a_place_says_nothing_about_who_else_saved_it(self, client: AsyncClient, other_client: AsyncClient) -> None:
    # It was unique across users: the second to save a clinic got a 500, learning someone else had.
    clinic = {"name": "Kliniken", "latitude": 59.3, "longitude": 18.0, "google_place_id": "ChIJ-clinic"}
    assert (await client.post("/v1/places", json=clinic)).status_code == 201
    assert (await other_client.post("/v1/places", json=clinic)).status_code == 201
    assert (await client.post("/v1/places", json=clinic)).status_code == 409

  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_places(self, client: AsyncClient, other_client: AsyncClient) -> None:
    place = await _create(client, "/v1/places", {"name": "A's cafe", "latitude": 59.9, "longitude": 10.7})

    assert (await other_client.get("/v1/places")).json()["items"] == []
    assert (await other_client.get(f"/v1/places/{place['id']}")).status_code == 404
    assert (await other_client.patch(f"/v1/places/{place['id']}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/places/{place['id']}")).status_code == 404

    assert [p["name"] for p in (await client.get("/v1/places")).json()["items"]] == ["A's cafe"]
    assert (await client.get(f"/v1/places/{place['id']}")).json()["name"] == "A's cafe"


class TestLocationHistory:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_location_history(self, client: AsyncClient, other_client: AsyncClient) -> None:
    def visit(day: int, place: str) -> dict[str, Any]:
      return {
        "startTime": f"2026-09-0{day}T10:00:00.000+02:00",
        "endTime": f"2026-09-0{day}T11:00:00.000+02:00",
        "visit": {"hierarchyLevel": "0", "topCandidate": {"placeID": place, "placeLocation": "geo:59.3,18.0"}},
      }

    async def upload(c: AsyncClient, segments: list[dict[str, Any]]) -> dict[str, Any]:
      resp = await c.post("/v1/location-history/import", files={"file": ("Timeline.json", json.dumps(segments).encode(), "application/json")})
      assert resp.status_code == 200, resp.text
      return resp.json()

    await upload(client, [visit(1, "a-home"), visit(2, "a-office"), visit(3, "a-gym")])

    summary = (await other_client.get("/v1/location-history/summary")).json()
    assert summary["days"] == [] and summary["last_import"] is None
    assert (await other_client.get("/v1/location-history/day", params={"date": "2026-09-01"})).json()["visits"] == []

    # The same segments from B are B's own: nothing of A's is matched, edited or removed.
    other = await upload(other_client, [visit(1, "b-home"), visit(3, "a-gym")])
    assert (other["added"], other["updated"], other["removed"], other["unchanged"]) == (2, 0, 0, 0)

    assert [v["place_id"] for v in (await client.get("/v1/location-history/day", params={"date": "2026-09-01"})).json()["visits"]] == ["a-home"]
    assert (await client.get("/v1/location-history/summary")).json()["days"] == ["2026-09-01", "2026-09-02", "2026-09-03"]


class TestContacts:
  @pytest_asyncio.fixture
  async def _redis(self) -> AsyncIterator[None]:
    redis = create_redis("script")
    app.dependency_overrides[get_redis] = lambda: redis
    yield
    app.dependency_overrides.pop(get_redis)
    await redis.aclose()

  @pytest.mark.asyncio
  async def test_other_user_cannot_see_or_sync_contacts(
    self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    account = CalendarAccount(user_id=user.id, provider=CalendarProvider.google, email="a@example.com", encrypted_credentials="not-used", can_read_people=True)
    await save_fixture(account)
    source = ContactSource(user_id=user.id, account_id=account.id)
    await save_fixture(source)
    contact = Contact(
      user_id=user.id,
      source_id=source.id,
      resource_name="people/c1",
      person={},
      display_name="A's friend",
      birthday_month=1,
      birthday_day=1,
      methods=[ContactMethod(kind=ContactMethodKind.phone, value="+46701234567")],
    )
    await save_fixture(contact)
    queued: list[UUID] = []
    monkeypatch.setattr("api.contacts.endpoints.request_sync", queued.append)

    assert (await other_client.get("/v1/contacts")).json()["items"] == []
    assert (await other_client.get("/v1/contacts", params={"search": "4670"})).json()["items"] == []
    assert (await other_client.get(f"/v1/contacts/{contact.id}")).status_code == 404
    assert (await other_client.get("/v1/contacts/sources")).json() == []
    assert (await other_client.post("/v1/contacts/sync")).status_code == 202
    assert queued == []
    assert (await other_client.get("/v1/contacts/reminders", params={"days": 366})).json() == {"dates": []}
    assert (await other_client.put(f"/v1/contacts/{contact.id}/tags", json={"tags": ["pwned"]})).status_code == 404
    entry = (await client.post(f"/v1/contacts/{contact.id}/interactions", json={"note": "A's secret"})).json()
    assert (await other_client.get(f"/v1/contacts/{contact.id}/interactions")).status_code == 404
    assert (await other_client.post(f"/v1/contacts/{contact.id}/interactions", json={"note": "planted"})).status_code == 404
    assert (await other_client.delete(f"/v1/contacts/{contact.id}/interactions/{entry['id']}")).status_code == 404
    calendar = Calendar(account_id=account.id, external_id="a-cal", name="A", color="#000000")
    await save_fixture(calendar)
    event = CalendarEvent(
      calendar_id=calendar.id,
      external_id="e1",
      title="A's friend lunch",
      all_day=True,
      start_date=utc_now().date() - timedelta(days=1),
      end_date=utc_now().date(),
    )
    await save_fixture(event)
    assert (await other_client.get("/v1/contacts/follow-ups")).json() == []
    assert (await other_client.get("/v1/contacts/brief", params={"calendar_event_id": str(event.id)})).status_code == 404
    assert (await other_client.post(f"/v1/contacts/{contact.id}/dismissals", json={"calendar_event_id": str(event.id)})).status_code == 404

    assert [(c["display_name"], c["tags"]) for c in (await client.get("/v1/contacts")).json()["items"]] == [("A's friend", [])]
    assert [d["contact"]["display_name"] for d in (await client.get("/v1/contacts/reminders", params={"days": 366})).json()["dates"]] == ["A's friend"]
    timeline = (await client.get(f"/v1/contacts/{contact.id}/interactions")).json()
    assert [(e["note"], e["source"]) for e in timeline] == [("A's secret", "manual"), (None, "calendar")]
    assert [f["event"]["title"] for f in (await client.get("/v1/contacts/follow-ups")).json()] == ["A's friend lunch"]

  @pytest.mark.asyncio
  async def test_other_user_cannot_change_add_to_or_delete_contacts(
    self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User, _redis: None
  ) -> None:
    account = CalendarAccount(
      user_id=user.id, provider=CalendarProvider.google, email="a@example.com", encrypted_credentials="not-used", can_read_people=True, can_write_contacts=True
    )
    await save_fixture(account)
    source = ContactSource(user_id=user.id, account_id=account.id)
    await save_fixture(source)
    contact = Contact(user_id=user.id, source_id=source.id, resource_name="people/c1", person={}, display_name="A's friend", methods=[])
    await save_fixture(contact)

    assert (await other_client.patch(f"/v1/contacts/{contact.id}", json={"nickname": "pwned"})).status_code == 404
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n").decode()
    assert (await other_client.put(f"/v1/contacts/{contact.id}/photo", json={"photo": png})).status_code == 404
    assert (await other_client.delete(f"/v1/contacts/{contact.id}")).status_code == 404
    assert (await other_client.post("/v1/contacts", json={"source_id": str(source.id), "given_name": "Planted"})).status_code == 404
    assert (await other_client.post(f"/v1/contacts/sources/{source.id}/authorize")).status_code == 404

    assert (await client.get(f"/v1/contacts/{contact.id}")).json()["nickname"] is None


class TestRecipes:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_recipes(self, client: AsyncClient, other_client: AsyncClient) -> None:
    recipe = await _create(client, "/v1/recipes", {"title": "A's recipe", "content": "secret sauce"})

    assert (await other_client.get("/v1/recipes")).json()["items"] == []
    assert (await other_client.get(f"/v1/recipes/{recipe['id']}")).status_code == 404
    assert (await other_client.patch(f"/v1/recipes/{recipe['id']}", json={"title": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/recipes/{recipe['id']}")).status_code == 404

    assert (await client.get(f"/v1/recipes/{recipe['id']}")).json()["title"] == "A's recipe"

  @pytest.mark.asyncio
  async def test_other_user_cannot_see_or_change_when_a_recipe_was_cooked(self, client: AsyncClient, other_client: AsyncClient) -> None:
    recipe = await _create(client, "/v1/recipes", {"title": "A's recipe"})
    cooks = f"/v1/recipes/{recipe['id']}/cooks"
    assert (await client.put(f"{cooks}/2026-10-08")).status_code == 200

    assert (await other_client.get(cooks)).status_code == 404
    assert (await other_client.put(f"{cooks}/2026-10-09")).status_code == 404
    assert (await other_client.delete(f"{cooks}/2026-10-08")).status_code == 404

    assert (await client.get(cooks)).json()["days"] == ["2026-10-08"]


class TestCounters:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_counters(self, client: AsyncClient, other_client: AsyncClient) -> None:
    counter = await _create(client, "/v1/counters", {"name": "A counter"})
    reset = await _create(client, f"/v1/counters/{counter['id']}/resets", {})

    assert (await other_client.get("/v1/counters")).json() == []
    assert (await other_client.patch(f"/v1/counters/{counter['id']}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.get(f"/v1/counters/{counter['id']}/resets")).status_code == 404
    assert (await other_client.post(f"/v1/counters/{counter['id']}/resets")).status_code == 404
    assert (await other_client.delete(f"/v1/counters/{counter['id']}/resets/{reset['id']}")).status_code == 404
    assert (await other_client.delete(f"/v1/counters/{counter['id']}")).status_code == 404

    assert [c["name"] for c in (await client.get("/v1/counters")).json()] == ["A counter"]
    assert len((await client.get(f"/v1/counters/{counter['id']}/resets")).json()) == 1


class TestRecurring:
  @pytest.mark.asyncio
  async def test_other_user_cannot_see_or_review_recurring_payments(
    self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User
  ) -> None:
    account = BankAccount(name="A's", currency="SEK", base_balance=0, subtype="checking", user_id=user.id)
    await save_fixture(account)
    for months in range(1, 5):
      day = utc_now().date() - relativedelta(months=months)
      await save_fixture(
        Transaction(
          amount=11_900,
          currency="SEK",
          transaction_date=day,
          direction=TransactionDirection.debit,
          dedup_hash=uuid4().hex,
          description="A's subscription",
          bank_account_id=account.id,
          user_id=user.id,
        )
      )
    [series] = (await client.get("/v1/recurring")).json()["series"]
    review = await _create(client, "/v1/recurring/reviews", {"key": series["key"], "typical_amount": series["typical_amount"], "name": "Mine"})

    assert (await other_client.get("/v1/recurring")).json()["series"] == []
    assert (await other_client.patch(f"/v1/recurring/reviews/{review['id']}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/recurring/reviews/{review['id']}")).status_code == 404
    await _create(other_client, "/v1/recurring/reviews", {"key": series["key"], "typical_amount": series["typical_amount"], "decision": "dismissed"})

    [after] = (await client.get("/v1/recurring")).json()["series"]
    assert (after["name"], after["decision"]) == ("Mine", None)


class TestTimeTracking:
  @pytest.mark.asyncio
  async def test_other_user_cannot_see_or_use_time_tracking(self, client: AsyncClient, other_client: AsyncClient) -> None:
    project = await _create(client, "/v1/time/projects", {"name": "Audit", "color": "#4a9ee0"})
    span = {"start_ts": "2026-10-06T07:00:00Z", "end_ts": "2026-10-06T08:00:00Z"}
    entry = await _create(client, "/v1/time/entries", {"time_project_id": project["id"], **span})
    week = {"start": "2026-10-05T00:00:00Z", "end": "2026-10-12T00:00:00Z"}
    summary = {"year": 2026, "tz_name": "UTC"}

    assert (await other_client.get("/v1/time/projects")).json() == []
    assert (await other_client.patch(f"/v1/time/projects/{project['id']}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.post("/v1/time/entries", json={"time_project_id": project["id"], **span})).status_code == 404
    assert (await other_client.get("/v1/time/entries", params=week)).json() == []
    assert (await other_client.patch(f"/v1/time/entries/{entry['id']}", json={"note": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/time/entries/{entry['id']}")).status_code == 404
    assert (await other_client.get("/v1/time/summary", params=summary)).json()["totals"] == []

    own = await other_client.post("/v1/time/projects", json={"name": "Mine", "color": "#33b679"})
    assert own.status_code == 201
    stolen = await other_client.patch(f"/v1/time/entries/{entry['id']}", json={"time_project_id": own.json()["id"]})
    assert stolen.status_code == 404

    assert [e["note"] for e in (await client.get("/v1/time/entries", params=week)).json()] == [None]
    assert (await client.get("/v1/time/summary", params=summary)).json()["totals"][0]["seconds"] == 3600


class TestAssistantNotes:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_assistant_notes(self, client: AsyncClient, other_client: AsyncClient, session: AsyncSession, user: User) -> None:
    await AssistantNoteRepository.from_session(session).save(user.id, "morgonrapport", "A's streak")
    await session.flush()

    assert (await other_client.get("/v1/assistant-notes")).json() == {"notes": []}
    assert [n["content"] for n in (await client.get("/v1/assistant-notes")).json()["notes"]] == ["A's streak"]

  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_restore_versions(
    self, client: AsyncClient, other_client: AsyncClient, session: AsyncSession, user: User, other_user: User
  ) -> None:
    notes = AssistantNoteRepository.from_session(session)
    await notes.save(user.id, "morgonrapport", "A's first")
    await notes.save(user.id, "morgonrapport", "A's second")
    [version] = (await client.get("/v1/assistant-notes/morgonrapport/versions")).json()["versions"]
    restore = f"/v1/assistant-notes/morgonrapport/versions/{version['id']}/restore"

    assert (await other_client.get("/v1/assistant-notes/morgonrapport/versions")).status_code == 404
    assert (await other_client.post(restore)).status_code == 404
    # Nor through a note of their own under the same key.
    await notes.save(other_user.id, "morgonrapport", "B's")
    assert (await other_client.get("/v1/assistant-notes/morgonrapport/versions")).json() == {"versions": []}
    assert (await other_client.post(restore)).status_code == 404
    assert [n["content"] for n in (await client.get("/v1/assistant-notes")).json()["notes"]] == ["A's second"]


class TestMemoryFacts:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_correct_or_forget_facts(
    self, client: AsyncClient, other_client: AsyncClient, session: AsyncSession, user: User
  ) -> None:
    fact = MemoryFact(user_id=user.id, area="kropp", attribute="skostorlek", statement="44", kind=MemoryKind.stated, status=MemoryStatus.confirmed)
    session.add(fact)
    await session.flush()

    assert (await other_client.get("/v1/memory/facts")).json() == {"facts": []}
    assert (await other_client.patch(f"/v1/memory/facts/{fact.id}", json={"statement": "39"})).status_code == 404
    assert (await other_client.delete(f"/v1/memory/facts/{fact.id}")).status_code == 404
    assert [f["statement"] for f in (await client.get("/v1/memory/facts")).json()["facts"]] == ["44"]

  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_the_timeline_or_people(self, client: AsyncClient, other_client: AsyncClient) -> None:
    saved = await client.post("/v1/memory/events", json={"title": "Dinner", "happened_on": "2026-05-03", "people": ["Anna"]})
    assert saved.status_code == 200, saved.text
    event = saved.json()
    [person] = (await client.get("/v1/memory/people")).json()["people"]
    person_path = f"/v1/memory/people/{person['id']}"

    assert (await other_client.get("/v1/memory/events")).json() == {"events": [], "total": 0}
    overwrite = {"title": "pwned", "happened_on": "2026-05-03", "event_id": event["id"]}
    assert (await other_client.post("/v1/memory/events", json=overwrite)).status_code == 404
    assert (await other_client.delete(f"/v1/memory/events/{event['id']}")).status_code == 404
    assert (await other_client.get("/v1/memory/people")).json() == {"people": []}
    assert (await other_client.get(person_path)).status_code == 404
    assert (await other_client.patch(person_path, json={"name": "pwned"})).status_code == 404
    assert (await other_client.delete(person_path)).status_code == 404

    assert [e["title"] for e in (await client.get("/v1/memory/events")).json()["events"]] == ["Dinner"]
    dossier = (await client.get(person_path)).json()
    assert (dossier["person"]["name"], [e["title"] for e in dossier["timeline"]]) == ("Anna", ["Dinner"])

    assert (await client.patch(person_path, json={"relation": "Cousin"})).json()["relation"] == "Cousin"
    assert (await client.post("/v1/memory/events", json={"title": "Born", "happened_on": "1992-05-03", "about": "Anna"})).status_code == 200
    assert [e["title"] for e in (await client.get(person_path)).json()["life"]] == ["Born"]
    assert (await client.delete(person_path)).status_code == 204
    assert (await client.get("/v1/memory/people")).json() == {"people": []}
    # What the user did stays and no longer names anyone; their own life goes with them.
    assert [(e["title"], e["people"]) for e in (await client.get("/v1/memory/events")).json()["events"]] == [("Dinner", [])]
    assert (await client.delete(f"/v1/memory/events/{event['id']}")).status_code == 204
    assert (await client.get("/v1/memory/events")).json()["total"] == 0


class TestNotifications:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_mark_notifications(self, client: AsyncClient, other_client: AsyncClient) -> None:
    notification = await _create(client, "/v1/notifications", {"title": "A's alert"})

    listing = (await other_client.get("/v1/notifications")).json()
    assert listing["notifications"] == []
    assert listing["unread_count"] == 0
    assert (await other_client.post(f"/v1/notifications/{notification['id']}/read")).status_code == 404
    assert (await other_client.post("/v1/notifications/read-all")).json()["marked_read"] == 0

    own = (await client.get("/v1/notifications")).json()
    assert own["unread_count"] == 1


class TestDevices:
  @pytest.mark.asyncio
  async def test_same_device_key_is_separate_per_user(self, client: AsyncClient, other_client: AsyncClient) -> None:
    await client.get("/v1/projects", headers={"X-Device-Id": "shared-key", "X-Device-Name": "A laptop"})
    devices = (await client.get("/v1/devices")).json()
    assert [d["name"] for d in devices] == ["A laptop"]
    device_id = devices[0]["id"]

    await other_client.get("/v1/projects", headers={"X-Device-Id": "shared-key", "X-Device-Name": "B laptop"})
    assert [d["name"] for d in (await other_client.get("/v1/devices")).json()] == ["B laptop"]
    assert (await other_client.patch(f"/v1/devices/{device_id}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/devices/{device_id}")).status_code == 404

    assert [d["name"] for d in (await client.get("/v1/devices")).json()] == ["A laptop"]


class TestBankingAndTransactions:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_bank_accounts(self, client: AsyncClient, other_client: AsyncClient) -> None:
    account = await _create(client, "/v1/bank-accounts", {"name": "A checking", "currency": "NOK", "subtype": "checking"})

    assert (await other_client.get("/v1/bank-accounts")).json()["items"] == []
    assert (await other_client.get(f"/v1/bank-accounts/{account['id']}")).status_code == 404
    assert (await other_client.patch(f"/v1/bank-accounts/{account['id']}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/bank-accounts/{account['id']}")).status_code == 404

    assert (await client.get(f"/v1/bank-accounts/{account['id']}")).json()["name"] == "A checking"

  @pytest.mark.asyncio
  async def test_other_user_cannot_file_their_transactions_under_my_category(
    self, client: AsyncClient, other_client: AsyncClient, save_owned: SaveFixture, save_fixture: SaveFixture, other_user: User
  ) -> None:
    # Reports join categories by id alone: B would see my category's name and my "excluded" flag would change B's totals.
    mine = Category(name="Groceries", slug="groceries", color="#22c55e")
    await save_owned(mine)
    account = await _create(other_client, "/v1/bank-accounts", {"name": "B checking", "currency": "SEK", "subtype": "checking"})
    tx = Transaction(
      user_id=other_user.id,
      amount=5_000,
      currency="SEK",
      transaction_date=datetime.now(UTC).date(),
      direction=TransactionDirection.debit,
      dedup_hash=f"b-{uuid4().hex}",
      description="B's shop",
      bank_account_id=UUID(account["id"]),
    )
    await save_fixture(tx)

    assert (await other_client.patch(f"/v1/transactions/{tx.id}", json={"category_id": str(mine.id)})).status_code == 404
    assert (await other_client.patch("/v1/transactions/bulk", json={"ids": [str(tx.id)], "category_id": str(mine.id)})).status_code == 404
    categorize = await other_client.post("/v1/transactions/categorize-by-description", json={"description": "B's shop", "category_id": str(mine.id)})
    assert categorize.status_code == 404
    assert (await other_client.get("/v1/transactions")).json()["items"][0]["category_id"] is None

  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_transactions(
    self, client: AsyncClient, other_client: AsyncClient, save_owned: SaveFixture, other_user: User
  ) -> None:
    account = await _create(client, "/v1/bank-accounts", {"name": "A checking", "currency": "NOK", "subtype": "checking"})
    category = Category(name="Groceries", slug="groceries", color="#22c55e")
    await save_owned(category)
    today = datetime.now(UTC).date()
    tx = Transaction(
      amount=12_300,
      currency="NOK",
      transaction_date=today,
      direction=TransactionDirection.debit,
      dedup_hash=f"a-{uuid4().hex}",
      description="A's grocery store",
      bank_account_id=UUID(account["id"]),
      category_id=category.id,
      transfer_id=uuid4(),
      tags=["A's trip"],
    )
    await save_owned(tx)
    tx_id = str(tx.id)

    assert (await other_client.get("/v1/transactions")).json()["items"] == []
    assert (await other_client.get("/v1/categories")).json()["items"] == []
    assert all(m["income"] == 0 and m["expenses"] == 0 for m in (await other_client.get("/v1/transactions/monthly-flow")).json()["items"])
    spending = await other_client.get("/v1/transactions/spending-by-category", params={"year": today.year, "month": today.month})
    assert spending.json()["items"] == []
    exported = (await other_client.get("/v1/transactions/export")).content.decode("utf-8-sig")
    assert "A's grocery store" not in exported and len(exported.splitlines()) == 1
    with_receipts = zipfile.ZipFile(io.BytesIO((await other_client.get("/v1/transactions/export/receipts")).content))
    assert len(with_receipts.read("transactions.csv").decode("utf-8-sig").splitlines()) == 1

    assert (await other_client.patch(f"/v1/transactions/{tx_id}", json={"is_business": True})).status_code == 404
    assert (await other_client.delete(f"/v1/transactions/{tx_id}/transfer")).status_code == 404
    assert (await other_client.put(f"/v1/transactions/{tx_id}/name", json={"name": "Mine now"})).status_code == 404
    assert (await other_client.post("/v1/transactions/names", json={"description": "A's grocery store", "name": "Mine now"})).json()["renamed"] == 0
    bulk = await other_client.patch("/v1/transactions/bulk", json={"ids": [tx_id], "category_id": None})
    assert bulk.status_code == 404 or bulk.json()["updated"] == 0
    categorize = await other_client.post("/v1/transactions/categorize-by-description", json={"description": "A's grocery store", "category_id": None})
    assert categorize.status_code == 404 or categorize.json()["updated"] == 0
    delete = await other_client.request("DELETE", "/v1/transactions", json={"ids": [tx_id]})
    assert delete.status_code == 404 or delete.json().get("deleted", 0) == 0
    assert (await other_client.get("/v1/transactions/tags")).json() == {"items": [], "names": []}
    assert (await other_client.get("/v1/transactions", params={"tag": "A's trip"})).json()["items"] == []
    tagged = await other_client.post("/v1/transactions/tags", json={"ids": [tx_id], "add": ["Mine now"], "remove": ["A's trip"]})
    assert tagged.json()["updated"] == 0
    assert (await other_client.post("/v1/transactions/review", json={"ids": [tx_id]})).json()["updated"] == 0

    imported = await other_client.post(
      "/v1/transactions/import",
      params={"bank": "marginalen", "bank_account_id": account["id"]},
      files={"file": ("export.csv", b"date,amount\n2024-01-01,1\n", "text/csv")},
    )
    assert imported.status_code == 404

    own = (await client.get("/v1/transactions")).json()["items"]
    assert [t["id"] for t in own] == [tx_id]
    assert own[0]["category_id"] == str(category.id)
    assert own[0]["is_business"] is False
    assert own[0]["transfer_id"] == str(tx.transfer_id)
    assert own[0]["name"] is None
    assert own[0]["tags"] == ["A's trip"]
    assert own[0]["reviewed"] is False

  @pytest.mark.asyncio
  async def test_other_user_cannot_file_their_transactions_under_this_users_category(
    self, client: AsyncClient, other_client: AsyncClient, save_owned: SaveFixture, save_fixture: SaveFixture, other_user: User
  ) -> None:
    category = Category(name="A's private category", slug="a-private", color="#22c55e")
    await save_owned(category)
    account = BankAccount(name="B checking", currency="NOK", base_balance=0, subtype="checking", user_id=other_user.id)
    await save_fixture(account)
    tx = Transaction(
      amount=5_000,
      currency="NOK",
      transaction_date=datetime.now(UTC).date(),
      direction=TransactionDirection.debit,
      dedup_hash=f"b-{uuid4().hex}",
      description="B's corner shop",
      bank_account_id=account.id,
      user_id=other_user.id,
    )
    await save_fixture(tx)

    assert (await other_client.patch(f"/v1/transactions/{tx.id}", json={"category_id": str(category.id)})).status_code == 404
    assert (await other_client.patch("/v1/transactions/bulk", json={"ids": [str(tx.id)], "category_id": str(category.id)})).status_code == 404
    by_description = await other_client.post(
      "/v1/transactions/categorize-by-description", json={"description": "B's corner shop", "category_id": str(category.id)}
    )
    assert by_description.status_code == 404

    [own] = (await other_client.get("/v1/transactions")).json()["items"]
    assert own["category_id"] is None

  @pytest.mark.asyncio
  async def test_other_user_cannot_change_use_or_preview_against_my_categories_and_rules(
    self, client: AsyncClient, other_client: AsyncClient, save_owned: SaveFixture
  ) -> None:
    account = await _create(client, "/v1/bank-accounts", {"name": "A checking", "currency": "SEK", "subtype": "checking"})
    group = await _create(client, "/v1/categories", {"name": "A group"})
    mine = await _create(client, "/v1/categories", {"name": "A food", "parent_id": group["id"]})
    await save_owned(
      Transaction(
        amount=5_000,
        currency="SEK",
        transaction_date=datetime.now(UTC).date(),
        direction=TransactionDirection.debit,
        dedup_hash=f"a-{uuid4().hex}",
        description="A corner shop",
        bank_account_id=UUID(account["id"]),
      )
    )
    rule = await _create(client, "/v1/categories/rules", {"category_id": mine["id"], "pattern": "corner"})
    their_group = await _create(other_client, "/v1/categories", {"name": "B group"})
    theirs = await _create(other_client, "/v1/categories", {"name": "B food", "parent_id": their_group["id"]})
    their_rule = await _create(other_client, "/v1/categories/rules", {"category_id": theirs["id"], "pattern": "shop"})

    assert (await other_client.patch(f"/v1/categories/{mine['id']}", json={"name": "pwned"})).status_code == 404
    assert (await other_client.delete(f"/v1/categories/{mine['id']}", params={"leave_uncategorized": True})).status_code == 404
    assert (await other_client.post("/v1/categories", json={"name": "B in A's group", "parent_id": group["id"]})).status_code == 404
    assert (await other_client.patch(f"/v1/categories/{theirs['id']}", json={"parent_id": group["id"]})).status_code == 404
    assert (await other_client.delete(f"/v1/categories/{theirs['id']}", params={"move_to": mine["id"]})).status_code == 404
    assert (await other_client.patch(f"/v1/categories/rules/{rule['id']}", json={"pattern": "pwned"})).status_code == 404
    assert (await other_client.patch(f"/v1/categories/rules/{their_rule['id']}", json={"category_id": mine["id"]})).status_code == 404
    assert (await other_client.post("/v1/categories/rules/preview", json={"pattern": "corner", "rule_id": rule["id"]})).status_code == 404
    preview = (await other_client.post("/v1/categories/rules/preview", json={"pattern": "corner"})).json()
    assert (preview["match_count"], preview["items"]) == (0, [])

    own = {c["id"]: c for c in (await client.get("/v1/categories")).json()["items"]}
    assert (own[mine["id"]]["name"], own[mine["id"]]["parent_id"], own[mine["id"]]["transaction_count"]) == ("A food", group["id"], 1)
    [own_rule] = (await client.get("/v1/categories/rules")).json()["items"]
    assert (own_rule["pattern"], own_rule["category_id"], own_rule["transaction_count"]) == ("corner", mine["id"], 1)
    assert [c["name"] for c in (await other_client.get("/v1/categories")).json()["items"]] == ["B food", "B group"]

  @pytest.mark.asyncio
  async def test_klarna_import_into_other_users_account_is_rejected(
    self, client: AsyncClient, other_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    account = await _create(client, "/v1/bank-accounts", {"name": "A card", "currency": "NOK", "subtype": "credit"})

    async def _no_network(*_: Any, **__: Any) -> list[Any]:
      raise AssertionError("Klarna must not be called before the ownership check")

    monkeypatch.setattr("api.klarna.endpoints.fetch_klarna_items", _no_network)
    resp = await other_client.post("/v1/klarna/import", json={"bank_account_id": account["id"], "authorization": "Bearer x"})
    assert resp.status_code == 404
    responses = {
      "purchases": [{"data": {"transactionsList": {"items": []}}}],
      "active": {"data": {"metadata": {"amounts": {"total_you_owe": {"amount": 0}}}}},
      "completed": {"data": {}},
    }
    resp = await other_client.post("/v1/klarna/import-responses", json={"bank_account_id": account["id"], **responses})
    assert resp.status_code == 404


class TestTrades:
  @pytest.mark.asyncio
  async def test_a_trade_the_broker_took_back_goes_for_that_user_alone(
    self, session: AsyncSession, save_fixture: SaveFixture, user: User, other_user: User
  ) -> None:
    security = Security(name="Isolation Corp", asset_type=AssetType.stock, currency="SEK")
    await save_fixture(security)
    for owner, external_id in ((user, "t1"), (user, "t2"), (other_user, "t1")):
      account = BankAccount(name="Broker", currency="SEK", base_balance=0, subtype="isk", user_id=owner.id)
      await save_fixture(account)
      await save_fixture(
        Trade(
          security_id=security.id,
          bank_account_id=account.id,
          trade_type=TradeType.buy,
          trade_date=date(2024, 1, 15),
          quantity=1_000_000,
          price_per_unit=10_000,
          currency="SEK",
          user_id=owner.id,
          external_id=external_id,
        )
      )

    await ImportedTradeRepository.from_session(session).delete_external(user.id, ["t1"])

    left = (await session.execute(select(Trade.user_id, Trade.external_id))).all()
    assert {tuple(row) for row in left} == {(user.id, "t2"), (other_user.id, "t1")}

  @pytest.mark.asyncio
  async def test_other_user_cannot_see_trades_or_holdings(self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User) -> None:
    account = BankAccount(name="A broker", currency="SEK", base_balance=0, subtype="isk", user_id=user.id)
    await save_fixture(account)
    security = Security(name="Isolation Corp", asset_type=AssetType.stock, currency="SEK", isin="SE0000000099")
    await save_fixture(security)
    trade = Trade(
      security_id=security.id,
      bank_account_id=account.id,
      trade_type=TradeType.buy,
      trade_date=date(2024, 1, 15),
      quantity=1_000_000,
      price_per_unit=10_000,
      currency="SEK",
      user_id=user.id,
    )
    await save_fixture(trade)

    assert (await other_client.get("/v1/investments/trades")).json()["items"] == []
    assert (await other_client.get("/v1/investments/holdings")).json()["items"] == []

    [own] = (await client.get("/v1/investments/trades")).json()["items"]
    assert (own["id"], own["security_name"], own["bank_account_name"]) == (str(trade.id), "Isolation Corp", "A broker")
    assert [h["security_name"] for h in (await client.get("/v1/investments/holdings")).json()["items"]] == ["Isolation Corp"]


def _sleep_sample(start: datetime, minutes: int) -> dict[str, Any]:
  return {
    "healthkit_uuid": str(uuid4()),
    "sleep_value": 3,
    "sleep_value_name": "asleepCore",
    "start_date": start.isoformat(),
    "end_date": (start + timedelta(minutes=minutes)).isoformat(),
    "source_name": "Apple Watch",
    "source_bundle_id": "com.apple.health",
    "source_version": "11.0",
    "device_name": "Apple Watch",
    "sample_metadata": None,
  }


def _workout(start: datetime) -> dict[str, Any]:
  return {
    "healthkit_uuid": str(uuid4()),
    "workout_activity_type": 37,
    "workout_activity_type_name": "running",
    "start_date": start.isoformat(),
    "end_date": (start + timedelta(minutes=30)).isoformat(),
    "duration": 1800.0,
    "total_energy_burned": 350.0,
    "total_distance": 5000.0,
    "source_name": "Apple Watch",
    "source_bundle_id": "com.apple.health",
    "source_version": "11.0",
    "device_name": "Apple Watch",
    "workout_metadata": None,
    "statistics": None,
  }


class TestGym:
  @pytest.mark.asyncio
  async def test_other_user_cannot_see_take_over_or_change_exercises(self, client: AsyncClient, other_client: AsyncClient) -> None:
    exercise_id = str(uuid4())
    assert (await client.put(f"/v1/gym/exercises/{exercise_id}", json={"name": "Bench press"})).status_code == 200
    assert (await client.put(f"/v1/gym/exercises/{exercise_id}/sets/2026-10-08", json={"weight_kg": 60})).status_code == 200

    assert (await other_client.get("/v1/gym/exercises")).json()["exercises"] == []
    # The app picks ids, so another user sending A's id must not create, rename or take it.
    assert (await other_client.put(f"/v1/gym/exercises/{exercise_id}", json={"name": "Mine now"})).status_code == 404
    assert (await other_client.get(f"/v1/gym/exercises/{exercise_id}/sets")).status_code == 404
    assert (await other_client.put(f"/v1/gym/exercises/{exercise_id}/sets/2026-10-08", json={"weight_kg": 999})).status_code == 404
    assert (await other_client.delete(f"/v1/gym/exercises/{exercise_id}/sets/2026-10-08")).status_code == 404
    assert (await other_client.delete(f"/v1/gym/exercises/{exercise_id}")).status_code == 404
    # The same name is fine for someone else.
    assert (await other_client.put(f"/v1/gym/exercises/{uuid4()}", json={"name": "Bench press"})).status_code == 200

    [mine] = (await client.get("/v1/gym/exercises")).json()["exercises"]
    assert (mine["name"], mine["last_set"]) == ("Bench press", {"performed_on": "2026-10-08", "weight_kg": 60})


class TestHealthKit:
  @pytest.mark.asyncio
  async def test_other_user_sees_no_sleep_or_workouts(self, client: AsyncClient, other_client: AsyncClient) -> None:
    night = datetime.fromtimestamp(DAY_START, tz=UTC) + timedelta(hours=1)
    sample = _sleep_sample(night, 120)
    resp = await client.post("/v1/healthkit/sleep/sync", json={"samples": [sample], "deleted_uuids": []})
    assert resp.status_code == 200
    assert (await client.post("/v1/healthkit/workouts/sync", json={"workouts": [_workout(night)], "deleted_uuids": []})).status_code == 200

    window = {"start_ts": DAY_START, "end_ts": DAY_END}
    assert (await other_client.get("/v1/healthkit/sleep")).json()["items"] == []
    assert (await other_client.get("/v1/healthkit/sleep/daily", params=window)).json()["nights"] == []
    assert (await other_client.get("/v1/healthkit/sleep/summary", params=window)).json()["total_asleep_secs"] == 0
    assert (await other_client.get("/v1/healthkit/workouts")).json()["items"] == []

    # B deleting A's sample by its HealthKit UUID must not touch A's copy.
    await other_client.post("/v1/healthkit/sleep/sync", json={"samples": [], "deleted_uuids": [sample["healthkit_uuid"]]})
    assert len((await client.get("/v1/healthkit/sleep")).json()["items"]) == 1
    assert len((await client.get("/v1/healthkit/workouts")).json()["items"]) == 1

  @pytest.mark.asyncio
  async def test_other_user_sees_no_daily_metrics_or_summary(self, client: AsyncClient, other_client: AsyncClient) -> None:
    night = datetime.fromtimestamp(DAY_START, tz=UTC) + timedelta(hours=1)
    day = night.date().isoformat()
    await client.post("/v1/healthkit/sleep/sync", json={"samples": [_sleep_sample(night, 120)], "deleted_uuids": []})
    await client.post("/v1/healthkit/daily-metrics/sync", json={"days": [{"date": day, "steps": 9000, "hrv_ms": 60}]})

    params = {"date": day, "tz_name": "UTC"}
    other = (await other_client.get("/v1/healthkit/summary", params=params)).json()
    assert (other["sleep"], other["move"], other["energy"]) == (None, None, None)

    # B syncing the same date must not overwrite A's values.
    await other_client.post("/v1/healthkit/daily-metrics/sync", json={"days": [{"date": day, "steps": 1}]})
    assert (await client.get("/v1/healthkit/summary", params=params)).json()["move"]["steps"] == 9000


def _events(*local_ids: int, app_class: str = "secret-app") -> list[dict[str, Any]]:
  return [{"local_id": i, "ts": DAY_START + 9 * 3600 + i * 60, "state": "active", "app_class": app_class, "title": "A's private doc"} for i in local_ids]


class TestActivity:
  @pytest.mark.asyncio
  async def test_other_user_sees_no_activity(
    self, client: AsyncClient, other_client: AsyncClient, ingest_headers: dict[str, str], other_ingest_headers: dict[str, str]
  ) -> None:
    resp = await client.post("/v1/activity/batch", json={"source": SOURCE, "events": _events(1, 2, 3)}, headers=ingest_headers)
    assert resp.json()["inserted"] == 3

    window = {"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE}
    assert (await other_client.get("/v1/activity/sources")).json()["sources"] == []
    summary = (await other_client.get("/v1/activity/summary", params=window)).json()
    assert summary["apps"] == []
    assert summary["sources"] == []
    assert (await other_client.get("/v1/activity/daily", params=window)).json()["days"] == []
    assert (await other_client.get("/v1/activity/intraday", params=window)).json()["buckets"] == []
    timeline = (await other_client.get("/v1/timeline", params={"start_ts": DAY_START, "end_ts": DAY_END})).json()
    assert timeline["source"] is None
    assert all(lane["segments"] == [] for lane in timeline["lanes"])
    assert (await other_client.get("/v1/timeline", params={"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE})).json()["tracked_secs"] == 0

    day = {"start_ts": DAY_START, "end_ts": DAY_END}
    assert (await client.get("/v1/days/periods", params=day)).json()["periods"] != []
    assert (await other_client.get("/v1/days/periods", params=day)).json()["periods"] == []

  @pytest.mark.asyncio
  async def test_same_source_and_local_id_do_not_collide(
    self, client: AsyncClient, other_client: AsyncClient, ingest_headers: dict[str, str], other_ingest_headers: dict[str, str]
  ) -> None:
    await client.post("/v1/activity/batch", json={"source": SOURCE, "events": _events(1, 2)}, headers=ingest_headers)
    resp = await other_client.post("/v1/activity/batch", json={"source": SOURCE, "events": _events(1, 2, app_class="b-app")}, headers=other_ingest_headers)
    assert resp.json()["inserted"] == 2

    window = {"start_ts": DAY_START, "end_ts": DAY_END, "source": SOURCE}
    assert [a["app_class"] for a in (await client.get("/v1/activity/summary", params=window)).json()["apps"]] == ["secret-app"]
    assert [a["app_class"] for a in (await other_client.get("/v1/activity/summary", params=window)).json()["apps"]] == ["b-app"]


def _daily(input_tokens: int) -> dict[str, Any]:
  return {
    "device": "shared-device",
    "agent": "claude-code",
    "date": "2026-08-15",
    "models": [{"model": "claude-opus-4", "input_tokens": input_tokens, "output_tokens": 1, "cache_read_tokens": 0, "cache_creation_tokens": 0}],
  }


def _rate_limit(pct: float) -> dict[str, Any]:
  return {"device": "shared-device", "agent": "claude-code", "window_label": "session_5h", "utilization_pct": pct}


class TestAgentUsage:
  @pytest.mark.asyncio
  async def test_other_user_sees_and_overwrites_nothing(self, client: AsyncClient, other_client: AsyncClient) -> None:
    await client.post("/v1/agent-usage/sync", json={"daily": [_daily(100)], "rate_limits": [_rate_limit(42.0)]})
    window = {"start_date": "2026-08-01", "end_date": "2026-08-31"}

    assert (await other_client.get("/v1/agent-usage/status")).json()["entries"] == []
    assert (await other_client.get("/v1/agent-usage/daily", params=window)).json()["entries"] == []

    await other_client.post("/v1/agent-usage/sync", json={"daily": [_daily(999)], "rate_limits": [_rate_limit(99.0)]})
    assert [e["input_tokens"] for e in (await client.get("/v1/agent-usage/daily", params=window)).json()["entries"]] == [100]
    assert [e["utilization_pct"] for e in (await client.get("/v1/agent-usage/status")).json()["entries"]] == [42.0]
    assert [e["input_tokens"] for e in (await other_client.get("/v1/agent-usage/daily", params=window)).json()["entries"]] == [999]


class TestIngestTokens:
  @pytest.mark.asyncio
  async def test_tokens_are_private_and_revocable(self, client: AsyncClient, other_client: AsyncClient) -> None:
    created = await _create(client, "/v1/ingest-tokens", {"name": "monitor:laptop"})
    headers = {"X-Api-Key": created["token"]}

    assert (await other_client.get("/v1/ingest-tokens")).json() == []
    assert (await other_client.delete(f"/v1/ingest-tokens/{created['id']}")).status_code == 404
    assert [t["id"] for t in (await client.get("/v1/ingest-tokens")).json()] == [created["id"]]
    assert "token" not in (await client.get("/v1/ingest-tokens")).json()[0]

    assert (await client.post("/v1/activity/batch", json={"source": SOURCE, "events": []}, headers=headers)).status_code == 200
    assert (await client.delete(f"/v1/ingest-tokens/{created['id']}")).status_code == 204
    assert (await client.post("/v1/activity/batch", json={"source": SOURCE, "events": []}, headers=headers)).status_code == 401

  @pytest.mark.asyncio
  async def test_recreating_a_name_revokes_the_old_token(self, client: AsyncClient) -> None:
    old = await _create(client, "/v1/ingest-tokens", {"name": "monitor:laptop"})
    new = await _create(client, "/v1/ingest-tokens", {"name": "monitor:laptop"})
    body = {"source": SOURCE, "events": []}

    assert (await client.post("/v1/activity/batch", json=body, headers={"X-Api-Key": old["token"]})).status_code == 401
    assert (await client.post("/v1/activity/batch", json=body, headers={"X-Api-Key": new["token"]})).status_code == 200

  @pytest.mark.asyncio
  async def test_invalid_or_missing_token_rejected(self, client: AsyncClient) -> None:
    body = {"source": SOURCE, "events": []}
    assert (await client.post("/v1/activity/batch", json=body, headers={"X-Api-Key": "bsl_not-a-real-token"})).status_code == 401
    assert (await client.post("/v1/activity/batch", json=body)).status_code == 401


class TestBankConnections:
  @pytest.mark.asyncio
  async def test_other_user_cannot_see_link_sync_or_finish_bank_connections(
    self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User, session: AsyncSession, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    connection = BankConnection(
      user_id=user.id, bank_name="Skandia", bank_country="SE", encrypted_session_id=encrypt("session"), valid_until=datetime.now(UTC) + timedelta(days=90)
    )
    await save_fixture(connection)
    bank_account = BankConnectionAccount(connection_id=connection.id, identification_hash="hash", uid="uid", currency="SEK")
    await save_fixture(bank_account)
    others_account = await _create(other_client, "/v1/bank-accounts", {"name": "B's account", "currency": "SEK", "subtype": "checking"})
    other_id = (await session.execute(select(User.id).where(User.id != user.id))).scalar_one()
    monkeypatch.setattr(settings, "ENABLE_BANKING_APP_ID", "app")
    monkeypatch.setattr(settings, "ENABLE_BANKING_PRIVATE_KEY", "key")
    monkeypatch.setattr(settings, "ENABLE_BANKING_USER_IDS", [user.id, other_id])

    assert (await other_client.get("/v1/bank-connections")).json()["connections"] == []
    assert (await other_client.patch(f"/v1/bank-connections/accounts/{bank_account.id}", json={"bank_account_id": others_account["id"]})).status_code == 404
    assert (await other_client.post(f"/v1/bank-connections/{connection.id}/sync")).status_code == 404
    assert (await other_client.delete(f"/v1/bank-connections/{connection.id}")).status_code == 404
    a_state = encrypt(json.dumps({"user_id": str(user.id)}))
    assert (await other_client.post("/v1/bank-connections/callback", json={"code": "code", "state": a_state})).status_code == 400
    # Nor can A send its own bank's transactions into B's account.
    assert (await client.patch(f"/v1/bank-connections/accounts/{bank_account.id}", json={"bank_account_id": others_account["id"]})).status_code == 404

    [listed] = (await client.get("/v1/bank-connections")).json()["connections"]
    assert listed["accounts"][0]["bank_account_id"] is None


class TestCalendars:
  @pytest.mark.asyncio
  async def test_other_user_cannot_read_or_change_calendars(
    self, client: AsyncClient, other_client: AsyncClient, save_fixture: SaveFixture, user: User, session: AsyncSession
  ) -> None:
    account = CalendarAccount(user_id=user.id, provider=CalendarProvider.google, email="a@example.com", encrypted_credentials="not-used")
    await save_fixture(account)
    calendar = Calendar(account_id=account.id, external_id="primary", name="A's calendar", color="#3b82f6")
    await save_fixture(calendar)
    start = datetime.fromtimestamp(DAY_START, tz=UTC) + timedelta(hours=10)
    event = CalendarEvent(
      calendar_id=calendar.id, external_id="evt-1", title="A's private meeting", all_day=False, start_at=start, end_at=start + timedelta(hours=1)
    )
    await save_fixture(event)
    calendar_id = calendar.id

    window = {"start_ts": DAY_START, "end_ts": DAY_END}
    assert (await other_client.get("/v1/calendars/accounts")).json()["accounts"] == []
    assert (await other_client.get("/v1/calendars/events", params=window)).json()["events"] == []
    assert (await other_client.patch(f"/v1/calendars/{calendar.id}", json={"hidden": True})).status_code == 404
    assert (await other_client.post(f"/v1/calendars/accounts/{account.id}/sync")).status_code == 404
    assert (await other_client.delete(f"/v1/calendars/accounts/{account.id}")).status_code == 404

    events = (await client.get("/v1/calendars/events", params=window)).json()["events"]
    assert [e["title"] for e in events] == ["A's private meeting"]
    assert (await session.execute(select(Calendar.hidden).where(Calendar.id == calendar_id))).scalar_one() is False

  @pytest_asyncio.fixture
  async def _redis(self) -> AsyncIterator[None]:
    redis = create_redis("script")
    app.dependency_overrides[get_redis] = lambda: redis
    yield
    app.dependency_overrides.pop(get_redis)
    await redis.aclose()

  @pytest.fixture
  def _calendar_secrets(self, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "client-id")
    monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_SECRET", "client-secret")

  @pytest.mark.asyncio
  async def test_other_user_cannot_create_change_or_delete_events(
    self, other_client: AsyncClient, save_fixture: SaveFixture, user: User, session: AsyncSession, _calendar_secrets: None, _redis: None
  ) -> None:
    account = CalendarAccount(
      user_id=user.id, provider=CalendarProvider.google, email="a@example.com", encrypted_credentials=encrypt("refresh"), can_write=True
    )
    await save_fixture(account)
    calendar = Calendar(account_id=account.id, external_id="primary", name="A's calendar", color="#3b82f6", writable=True)
    await save_fixture(calendar)
    start = datetime.fromtimestamp(DAY_START, tz=UTC) + timedelta(hours=10)
    event = CalendarEvent(
      calendar_id=calendar.id, external_id="evt-1", title="A's meeting", all_day=False, start_at=start, end_at=start + timedelta(hours=1), editable=True
    )
    await save_fixture(event)
    event_id = event.id
    timing = {"start": {"date_time": "2024-01-15T12:00"}, "end": {"date_time": "2024-01-15T13:00"}, "time_zone": "Europe/Stockholm"}

    created = await other_client.post(f"/v1/calendars/{calendar.id}/events", json={"title": "Planted", "time_zone": "Europe/Stockholm", "timing": timing})
    assert created.status_code == 404, created.text
    changed = await other_client.patch(f"/v1/calendars/events/{event_id}", json={"time_zone": "Europe/Stockholm", "title": "Hijacked"})
    assert changed.status_code == 404, changed.text
    deleted = await other_client.delete(f"/v1/calendars/events/{event_id}", params={"time_zone": "Europe/Stockholm"})
    assert deleted.status_code == 404, deleted.text
    replied = await other_client.put(f"/v1/calendars/events/{event_id}/response", json={"response": "declined"})
    assert replied.status_code == 404, replied.text

    titles = (await session.execute(select(CalendarEvent.title).where(CalendarEvent.calendar_id == calendar.id))).scalars().all()
    assert titles == ["A's meeting"]

  @pytest.mark.asyncio
  async def test_google_sign_in_cannot_land_in_another_users_account(
    self, client: AsyncClient, other_client: AsyncClient, session: AsyncSession, _calendar_secrets: None
  ) -> None:
    url = (await client.post("/v1/calendars/google/authorize")).json()["url"]
    state = parse_qs(urlparse(url).query)["state"][0]

    resp = await other_client.post("/v1/calendars/google/callback", json={"code": "c", "state": state})

    assert resp.status_code in (400, 422), resp.text
    assert (await session.execute(select(CalendarAccount))).scalars().all() == []


class TestMail:
  @pytest.mark.asyncio
  async def test_other_user_cannot_see_or_touch_mail(
    self, client: AsyncClient, other_client: AsyncClient, session: AsyncSession, save_fixture: SaveFixture, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    await client.get("/v1/mail/accounts")
    owner = (await session.execute(select(User.id).where(User.auth0_sub == TEST_USER_INFO.sub))).scalar_one()
    account = MailAccount(user_id=owner, provider=MailProvider.icloud, email="a@icloud.com", username="a@icloud.com", encrypted_credentials="x")
    await save_fixture(account)
    folder = MailFolder(account_id=account.id, external_id="INBOX", name="Inbox", role=FolderRole.inbox)
    await save_fixture(folder)
    message = MailMessage(
      account_id=account.id,
      thread_id=uuid4(),
      subject="A's secret mail",
      sender_address="b@example.com",
      recipients={},
      received_at=utc_now(),
      size=1,
      unread=True,
      flagged=False,
      automated=False,
      attachments=[{"section": "2", "name": "a.pdf", "content_type": "application/pdf", "size": 1, "content_id": None, "encoding": None}],
    )
    await save_fixture(message)
    await save_fixture(MailPlacement(message_id=message.id, folder_id=folder.id, uid=1))
    checked: list[str] = []
    monkeypatch.setattr("api.mail.tasks.enqueue_job", lambda _, account_id: checked.append(account_id))
    monkeypatch.setitem(app.dependency_overrides, get_redis, lambda: None)

    assert len((await client.get("/v1/mail/threads")).json()["threads"]) == 1
    assert (await other_client.put("/v1/mail/settings", json={"show_pictures": True})).status_code == 200
    assert (await client.get("/v1/mail/accounts")).json()["show_pictures"] is False
    assert (await other_client.get("/v1/mail/accounts")).json()["accounts"] == []
    for params in ({}, {"folder_id": str(folder.id)}, {"account_id": str(account.id)}, {"search": "secret"}):
      assert (await other_client.get("/v1/mail/threads", params=params)).json()["threads"] == []
    assert (await other_client.get(f"/v1/mail/threads/{message.thread_id}")).status_code == 404
    assert (await other_client.patch(f"/v1/mail/threads/{message.thread_id}", json={"unread": False})).status_code == 404
    assert (await other_client.get(f"/v1/mail/messages/{message.id}/attachments/0")).status_code == 404
    assert (await other_client.post("/v1/mail/search", json={"query": "secret"})).json() == {"threads": [], "failed": []}
    assert (await other_client.post("/v1/mail/older", json={"folder_id": str(folder.id)})).json() == {"added": 0, "more": False, "failed": []}
    assert (await other_client.post("/v1/mail/check")).status_code == 202
    assert checked == []
    assert (await other_client.delete(f"/v1/mail/accounts/{account.id}")).status_code == 404
