"""Mail: connecting, the copy staying like the mailbox, and reading. All names and addresses are made up."""

import imaplib
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse
from uuid import UUID

import httpx
import pytest
import pytest_asyncio
from api.app import app as api_app
from api.calendars import http as provider_http
from api.common.encryption import decrypt, encrypt
from api.common.utils import utc_now
from api.mail import detect as detection
from api.mail import sync, tasks
from api.mail.apply import MailWriter
from api.mail.html import safe_html
from api.mail.messages import html_text
from api.models.calendar_account import CalendarAccount, CalendarProvider
from api.models.mail import MailAccount, MailBody, MailFolder, MailMessage, MailPlacement, MailProvider
from api.models.notification import Notification
from api.models.user import User
from api.postgres import AsyncSession
from api.redis import Redis, create_redis, get_redis
from api.settings import settings
from api.tests.fixtures.base import TEST_USER_HEADER, TEST_USER_INFO
from api.tests.fixtures.database import SaveFixture
from api.tests.mail_fakes import FakeConnection, FakeGmail, FakeICloud, mail
from cryptography.fernet import Fernet
from httpx import AsyncClient
from pytest_mock import MockerFixture
from sqlalchemy import func, select

NOW = utc_now().replace(microsecond=0)
OTHER = {TEST_USER_HEADER: "other"}


def ago(**kwargs: float) -> datetime:
  return NOW - timedelta(**kwargs)


@pytest.fixture(autouse=True)
def configured(monkeypatch: pytest.MonkeyPatch) -> None:
  monkeypatch.setattr(settings, "CREDENTIALS_ENCRYPTION_KEY", Fernet.generate_key().decode())
  monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_ID", "client")
  monkeypatch.setattr(settings, "GOOGLE_OAUTH_CLIENT_SECRET", "secret")


@pytest_asyncio.fixture
async def redis() -> AsyncIterator[Redis]:
  client = create_redis("script")
  await client.flushdb()
  api_app.dependency_overrides[get_redis] = lambda: client
  yield client
  api_app.dependency_overrides.pop(get_redis)
  await client.aclose()


@pytest.fixture
def icloud(monkeypatch: pytest.MonkeyPatch) -> FakeICloud:
  server = FakeICloud()
  monkeypatch.setattr(imaplib, "IMAP4_SSL", lambda *_, **__: FakeConnection(server))
  return server


@pytest.fixture
def gmail(monkeypatch: pytest.MonkeyPatch) -> FakeGmail:
  server = FakeGmail()
  transport = server.transport()
  monkeypatch.setattr(provider_http, "client", lambda: httpx.AsyncClient(transport=transport))
  return server


@pytest.fixture
def queued(mocker: MockerFixture) -> list[tuple[Any, ...]]:
  jobs: list[tuple[Any, ...]] = []

  def note(*args: Any, **options: Any) -> None:
    jobs.append((*args, options.get("delay")))

  mocker.patch.object(tasks, "enqueue_job", note)
  mocker.patch("api.mail.accounts.enqueue_job", note)
  return jobs


type SyncFixture = Callable[..., Awaitable[None]]


@pytest.fixture
def run(session: AsyncSession, redis: Redis, queued: list[tuple[Any, ...]], monkeypatch: pytest.MonkeyPatch) -> SyncFixture:
  """Runs the sync job as the worker does; with `until_done`, its following pieces too."""

  @asynccontextmanager
  async def session_maker() -> AsyncIterator[AsyncSession]:
    session.expunge_all()
    yield session
    await session.flush()

  monkeypatch.setattr(tasks, "AsyncSessionMaker", session_maker)
  monkeypatch.setattr(tasks.RedisMiddleware, "get", lambda: redis)

  async def go(account_id: UUID, *, until_done: bool = True) -> None:
    await tasks.sync_mail_account.__wrapped__(str(account_id))  # type: ignore[attr-defined]
    for _ in range(20):
      if not until_done or not await redis.exists(f"mail:following:{account_id}"):
        break
      await tasks.sync_mail_account.__wrapped__(str(account_id), True)  # type: ignore[attr-defined]
    session.expunge_all()

  return go


@pytest_asyncio.fixture
async def user(client: AsyncClient, session: AsyncSession) -> UUID:
  assert (await client.get("/v1/mail/accounts")).json() == {"accounts": [], "show_pictures": False}
  return (await session.execute(select(User.id).where(User.auth0_sub == TEST_USER_INFO.sub))).scalar_one()


@pytest_asyncio.fixture
async def apple(save_fixture: SaveFixture, user: UUID, icloud: FakeICloud) -> UUID:
  account = MailAccount(
    user_id=user, provider=MailProvider.icloud, email="me@icloud.com", username="me@icloud.com", encrypted_credentials=encrypt(icloud.password)
  )
  await save_fixture(account)
  return account.id


@pytest_asyncio.fixture
async def google(save_fixture: SaveFixture, user: UUID, gmail: FakeGmail) -> UUID:
  account = MailAccount(user_id=user, provider=MailProvider.google, email=gmail.email, username=gmail.email, encrypted_credentials=encrypt("refresh"))
  await save_fixture(account)
  return account.id


async def threads(client: AsyncClient, **params: Any) -> list[dict[str, Any]]:
  response = await client.get("/v1/mail/threads", params=params or {"role": "inbox"})
  assert response.status_code == 200, response.text
  return response.json()["threads"]


async def subjects(client: AsyncClient, **params: Any) -> list[str]:
  return [t["subject"] for t in await threads(client, **params)]


async def opened(client: AsyncClient, thread_id: str) -> dict[str, Any]:
  response = await client.get(f"/v1/mail/threads/{thread_id}")
  assert response.status_code == 200, response.text
  return response.json()


async def rows(session: AsyncSession, model: Any) -> int:
  return (await session.execute(select(func.count()).select_from(model))).scalar_one()


async def account_row(session: AsyncSession, account_id: UUID) -> MailAccount:
  return (await session.execute(select(MailAccount).where(MailAccount.id == account_id).execution_options(populate_existing=True))).scalar_one()


class TestDetect:
  @pytest.fixture(autouse=True)
  def servers(self, monkeypatch: pytest.MonkeyPatch) -> None:
    async def lookup(domain: str) -> list[str]:
      return {
        "work.example": ["aspmx.l.google.com"],
        "family.example": ["mx01.mail.icloud.com"],
        "office.example": ["office-example.mail.protection.outlook.com"],
        "trick.example": ["google.com.evil.example"],
      }.get(domain, [])

    monkeypatch.setattr(detection, "mail_servers", lookup)

  @pytest.mark.asyncio
  @pytest.mark.parametrize(
    ("email", "provider", "name", "needs_apple"),
    [
      ("a@Gmail.com", "google", "Google", False),
      ("a@me.com", "icloud", "iCloud", False),
      ("a@work.example", "google", "Google", False),
      ("a@family.example", "icloud", "iCloud", True),
      ("a@office.example", None, "Outlook", False),
      ("a@trick.example", None, None, False),
      ("a@nowhere.example", None, None, False),
    ],
  )
  async def test_finds_who_runs_the_mail(self, client: AsyncClient, email: str, provider: str | None, name: str | None, needs_apple: bool) -> None:
    found = (await client.post("/v1/mail/detect", json={"email": email})).json()

    assert (found["provider"], found["name"], found["needs_apple_address"]) == (provider, name, needs_apple)

  @pytest.mark.asyncio
  async def test_an_icloud_calendar_means_no_password_is_needed(self, client: AsyncClient, user: UUID, save_fixture: SaveFixture) -> None:
    await save_fixture(CalendarAccount(user_id=user, provider=CalendarProvider.icloud, email="me@icloud.com", encrypted_credentials=encrypt("x")))

    async def reuses(email: str, **options: Any) -> tuple[bool, bool]:
      found = (await client.post("/v1/mail/detect", json={"email": email}, **options)).json()
      return found["reuses_calendar"], found["needs_apple_address"]

    assert await reuses("Me@icloud.com") == (True, False)
    assert await reuses("me@family.example") == (True, False)
    assert await reuses("partner@icloud.com") == (False, False)
    assert await reuses("me@icloud.com", headers=OTHER) == (False, False)


class TestConnectICloud:
  @pytest.mark.asyncio
  async def test_with_a_password_typed_any_way_apple_shows_it(self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, queued: list[Any]) -> None:
    response = await client.post("/v1/mail/icloud", json={"email": "Me@icloud.com", "app_password": " ABCDEFGH ijklmnop "})

    assert response.status_code == 201, response.text
    assert (response.json()["email"], response.json()["fetching"]) == ("me@icloud.com", True)
    assert decrypt((await session.execute(select(MailAccount.encrypted_credentials))).scalar_one()) == icloud.password
    assert queued == [("sync_mail_account", response.json()["id"], None)]

  @pytest.mark.asyncio
  async def test_the_ordinary_password_is_never_sent_to_apple(self, client: AsyncClient, icloud: FakeICloud) -> None:
    icloud.password = "Secret123!"

    response = await client.post("/v1/mail/icloud", json={"email": "me@icloud.com", "app_password": "Secret123!"})

    assert response.status_code == 422
    assert "app-specific" in response.json()["detail"]
    assert icloud.commands == []

  @pytest.mark.asyncio
  async def test_a_refused_password_connects_nothing(self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud) -> None:
    response = await client.post("/v1/mail/icloud", json={"email": "me@icloud.com", "app_password": "aaaa-bbbb-cccc-dddd"})

    assert response.status_code == 422
    assert "didn't accept" in response.json()["detail"]
    assert await rows(session, MailAccount) == 0

  @pytest.mark.asyncio
  async def test_apple_being_down_isnt_called_a_wrong_password(self, client: AsyncClient, icloud: FakeICloud) -> None:
    icloud.down = True

    response = await client.post("/v1/mail/icloud", json={"email": "me@icloud.com", "app_password": icloud.password})

    assert response.status_code == 503
    assert "didn't answer" in response.json()["detail"]

  @pytest.mark.asyncio
  async def test_the_calendars_password_is_used_when_none_is_given(
    self,
    client: AsyncClient,
    session: AsyncSession,
    user: UUID,
    save_fixture: SaveFixture,
    icloud: FakeICloud,
    queued: list[Any],
    monkeypatch: pytest.MonkeyPatch,
  ) -> None:
    async def lookup(_domain: str) -> list[str]:
      return ["mx01.mail.icloud.com"]

    monkeypatch.setattr(detection, "mail_servers", lookup)
    await save_fixture(CalendarAccount(user_id=user, provider=CalendarProvider.icloud, email="me@icloud.com", encrypted_credentials=encrypt(icloud.password)))

    response = await client.post("/v1/mail/icloud", json={"email": "me@family.example"})
    without = await client.post("/v1/mail/icloud", json={"email": "me@icloud.com"}, headers=OTHER)

    assert response.status_code == 201, response.text
    assert (await session.execute(select(MailAccount.email, MailAccount.username))).tuples().all() == [("me@family.example", "me@icloud.com")]
    assert without.status_code == 422

  @pytest.mark.asyncio
  async def test_connecting_again_keeps_the_mail(self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail(), ago(days=1))
    await run(apple)
    account = await account_row(session, apple)
    account.needs_reconnect, account.sync_error = True, "refused"
    await session.flush()

    response = await client.post("/v1/mail/icloud", json={"email": "me@icloud.com", "app_password": icloud.password})

    assert (response.json()["id"], response.json()["needs_reconnect"], response.json()["error"]) == (str(apple), False, None)
    assert response.json()["message_count"] == 1


class TestConnectGoogle:
  async def _state(self, client: AsyncClient, **options: Any) -> str:
    url = (await client.get("/v1/mail/google/authorize", params={"email": "me@gmail.com"}, **options)).json()["url"]
    asked = parse_qs(urlparse(url).query)
    assert asked["scope"] == ["openid email https://www.googleapis.com/auth/gmail.modify"]
    # A sign-in for mail alone: a change of password ends it, and the calendar's has to live on.
    assert (asked["include_granted_scopes"], asked["login_hint"]) == (["false"], ["me@gmail.com"])
    return asked["state"][0]

  @pytest.mark.asyncio
  async def test_connects_the_mailbox_google_signed_in(self, client: AsyncClient, gmail: FakeGmail, queued: list[Any]) -> None:
    gmail.email = "Chosen@gmail.com"

    response = await client.post("/v1/mail/google/callback", json={"code": "c", "state": await self._state(client)})

    assert response.status_code == 201, response.text
    assert (response.json()["email"], len(queued)) == ("chosen@gmail.com", 1)

  @pytest.mark.asyncio
  async def test_a_sign_in_someone_else_started_is_refused(self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail) -> None:
    response = await client.post("/v1/mail/google/callback", json={"code": "c", "state": await self._state(client, headers=OTHER)})

    assert response.status_code == 400
    assert "different Bessel account" in response.json()["detail"]
    assert await rows(session, MailAccount) == 0

  @pytest.mark.asyncio
  async def test_an_unticked_box_is_explained(self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail) -> None:
    gmail.scope = "openid email"

    response = await client.post("/v1/mail/google/callback", json={"code": "c", "state": await self._state(client)})

    assert response.status_code == 400
    assert "tick the box" in response.json()["detail"]
    assert await rows(session, MailAccount) == 0

  @pytest.mark.asyncio
  async def test_says_when_the_gmail_api_is_off(self, client: AsyncClient, gmail: FakeGmail) -> None:
    gmail.failures["/profile"] = (403, json.dumps({"error": {"errors": [{"reason": "accessNotConfigured"}]}}))

    response = await client.post("/v1/mail/google/callback", json={"code": "c", "state": await self._state(client)})

    assert response.status_code == 503
    assert "Gmail API isn't turned on" in response.json()["detail"]


class TestDisconnect:
  @pytest.mark.asyncio
  async def test_the_copy_goes_and_the_mailbox_is_left_alone(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail(), ago(days=1))
    await run(apple)

    assert (await client.delete(f"/v1/mail/accounts/{apple}", headers=OTHER)).status_code == 404
    assert await rows(session, MailBody) == 1
    assert (await client.delete(f"/v1/mail/accounts/{apple}")).status_code == 204

    assert [await rows(session, m) for m in (MailAccount, MailFolder, MailMessage, MailPlacement, MailBody)] == [0, 0, 0, 0, 0]
    assert len(icloud.folders["INBOX"].mails) == 1

  @pytest.mark.asyncio
  @pytest.mark.parametrize("with_calendar", [True, False])
  async def test_googles_access_is_withdrawn_only_when_nothing_else_uses_it(
    self, client: AsyncClient, user: UUID, google: UUID, gmail: FakeGmail, save_fixture: SaveFixture, with_calendar: bool
  ) -> None:
    if with_calendar:
      await save_fixture(CalendarAccount(user_id=user, provider=CalendarProvider.google, email=gmail.email, encrypted_credentials=encrypt("calendar")))

    assert (await client.delete(f"/v1/mail/accounts/{google}")).status_code == 204

    assert gmail.revoked == ([] if with_calendar else ["refresh"])

  @pytest.mark.asyncio
  @pytest.mark.parametrize("with_mail", [True, False])
  async def test_disconnecting_the_calendar_spares_the_mail(
    self, client: AsyncClient, session: AsyncSession, user: UUID, google: UUID, gmail: FakeGmail, save_fixture: SaveFixture, with_mail: bool
  ) -> None:
    calendar = CalendarAccount(user_id=user, provider=CalendarProvider.google, email=gmail.email, encrypted_credentials=encrypt("calendar"))
    await save_fixture(calendar)
    if not with_mail:
      await session.delete(await account_row(session, google))
      await session.flush()

    assert (await client.delete(f"/v1/calendars/accounts/{calendar.id}")).status_code == 204

    assert gmail.revoked == ([] if with_mail else ["calendar"])


class TestICloudSync:
  @pytest.mark.asyncio
  async def test_the_last_year_is_copied_with_its_texts_encrypted(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail("Too old"), ago(days=400))
    icloud.add("INBOX", mail("Invoice", text="Pay by friday"), ago(days=300), "\\Seen")
    icloud.add("INBOX", mail("Dinner", text="Shall we eat"), ago(hours=1), "\\Flagged")

    await run(apple)

    assert [(t["subject"], t["unread"], t["flagged"], t["snippet"]) for t in await threads(client)] == [
      ("Dinner", True, True, "Shall we eat"),
      ("Invoice", False, False, "Pay by friday"),
    ]
    stored = (await session.execute(select(MailBody.encrypted))).scalars().all()
    assert len(stored) == 2
    assert all(b"friday" not in s and b"eat" not in s for s in stored)
    [account] = (await client.get("/v1/mail/accounts")).json()["accounts"]
    assert (account["fetching"], account["error"], account["message_count"]) == (False, None, 2)
    assert {f["role"]: f["name"] for f in account["folders"] if f["role"]} == {
      "inbox": "Inbox",
      "sent": "Sent Messages",
      "drafts": "Drafts",
      "archive": "Archive",
      "junk": "Junk",
      "trash": "Deleted Messages",
    }
    assert [f["name"] for f in account["folders"] if f["role"] is None] == ["Home/Bills (old)"]
    assert next(f["unread"] for f in account["folders"] if f["role"] == "inbox") == 1

  @pytest.mark.asyncio
  async def test_the_newest_come_first_and_the_rest_in_pieces(
    self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    monkeypatch.setattr(sync, "FIRST_PIECE", 2)
    monkeypatch.setattr(sync, "IMAP_PIECE", 3)
    for day in range(7, 0, -1):
      icloud.add("INBOX", mail(f"Day {day}"), ago(days=day))
    icloud.add("Archive", mail("Archived"), ago(days=2))

    await run(apple, until_done=False)
    assert await subjects(client) == ["Day 1", "Day 2"]
    assert (await client.get("/v1/mail/accounts")).json()["accounts"][0]["fetching"] is True

    await run(apple)
    assert len(await subjects(client)) == 7
    assert await subjects(client, role="archive") == ["Archived"]
    assert (await client.get("/v1/mail/accounts")).json()["accounts"][0]["fetching"] is False

  @pytest.mark.asyncio
  async def test_nothing_new_costs_no_look_into_any_folder(self, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail(), ago(days=1))
    await run(apple)
    icloud.commands.clear()

    await run(apple)

    assert icloud.commands == [("LOGIN",), ("LOGOUT",)]

  @pytest.mark.asyncio
  async def test_what_is_done_in_another_app_shows(self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    read = icloud.add("INBOX", mail("Read"), ago(days=3))
    deleted = icloud.add("INBOX", mail("Deleted for good"), ago(days=2))
    marked = icloud.add("INBOX", mail("About to go"), ago(days=1))
    await run(apple)

    icloud.flag("INBOX", read, "\\Seen")
    icloud.expunge("INBOX", deleted)
    icloud.flag("INBOX", marked, "\\Deleted")
    icloud.add("INBOX", mail("New"), ago(minutes=1))
    icloud.add("INBOX", mail("Deleted before it was seen"), ago(minutes=1), "\\Deleted")
    await run(apple)

    assert [(t["subject"], t["unread"]) for t in await threads(client)] == [("New", True), ("Read", False)]
    assert await rows(session, MailBody) == 2

  @pytest.mark.asyncio
  async def test_a_moved_mail_stays_the_same_mail(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    uid = icloud.add("INBOX", mail("Keep", message_id="<1@example.com>"), ago(days=1))
    await run(apple)
    [before] = await threads(client)
    first = (await opened(client, before["id"]))["messages"][0]["id"]

    icloud.move("INBOX", uid, "Archive")
    await run(apple)

    assert await subjects(client) == []
    [after] = await threads(client, role="archive")
    assert (await opened(client, after["id"]))["messages"][0]["id"] == first

  @pytest.mark.asyncio
  async def test_a_deleted_mails_text_goes_at_once(self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    uid = icloud.add("INBOX", mail("Oops", message_id="<1@example.com>", text="secret words"), ago(days=1))
    await run(apple)

    icloud.move("INBOX", uid, "Deleted Messages")
    await run(apple)

    assert await subjects(client) == []
    [thrown] = await threads(client, role="trash")
    assert (thrown["subject"], thrown["snippet"]) == ("Oops", None)
    assert await rows(session, MailBody) == 0
    assert (await opened(client, thrown["id"]))["messages"][0]["text"] == "secret words"
    assert await rows(session, MailBody) == 0

  @pytest.mark.asyncio
  async def test_a_cut_off_list_deletes_nothing(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    for day in (3, 2, 1):
      icloud.add("INBOX", mail(f"Day {day}"), ago(days=day))
    await run(apple)

    icloud.answers_only = 1
    icloud.add("INBOX", mail("New"), ago(minutes=1))
    await run(apple, until_done=False)
    assert {"Day 1", "Day 2", "Day 3"} <= set(await subjects(client))

    icloud.answers_only = None
    await run(apple)
    assert await subjects(client) == ["New", "Day 1", "Day 2", "Day 3"]

  @pytest.mark.asyncio
  async def test_a_sync_that_breaks_changes_nothing(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    uid = icloud.add("INBOX", mail("Here"), ago(days=1))
    await run(apple)
    icloud.expunge("INBOX", uid)
    icloud.add("INBOX", mail("New"), ago(minutes=1))
    real = FakeConnection._fetch

    def breaks(self: FakeConnection, uids: str, spec: str, *modifiers: str) -> Any:
      if "BODYSTRUCTURE" in spec:
        raise imaplib.IMAP4.abort("socket error")
      return real(self, uids, spec, *modifiers)

    monkeypatch.setattr(FakeConnection, "_fetch", breaks)
    await run(apple)

    assert await subjects(client) == ["Here"]
    assert (await account_row(session, apple)).sync_error == "iCloud Mail didn't answer"
    # It worked a moment ago: one failed check is no news yet.
    assert (await client.get("/v1/mail/accounts")).json()["accounts"][0]["error"] is None

  @pytest.mark.asyncio
  async def test_a_renumbered_folder_keeps_its_mail(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    for n in (1, 2):
      icloud.add("INBOX", mail(f"Mail {n}", message_id=f"<{n}@example.com>"), ago(days=n))
    await run(apple)
    before = set((await session.execute(select(MailMessage.id))).scalars())

    icloud.renumber("INBOX")
    await run(apple)

    assert await subjects(client) == ["Mail 1", "Mail 2"]
    assert set((await session.execute(select(MailMessage.id))).scalars()) == before
    [first, _] = await threads(client)
    assert (await client.patch(f"/v1/mail/threads/{first['id']}", json={"unread": False})).status_code == 204
    assert icloud.folders["INBOX"].mails[2].flags == {"\\Seen"}

  @pytest.mark.asyncio
  async def test_a_folder_that_is_gone_takes_its_mail_along(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("Home/Bills (old)", mail("Bill"), ago(days=1))
    icloud.add("INBOX", mail("Stays"), ago(days=1))
    await run(apple)

    del icloud.folders["Home/Bills (old)"]
    await run(apple)

    assert await subjects(client, search="bill") == []
    assert await subjects(client) == ["Stays"]

  @pytest.mark.asyncio
  async def test_a_password_refused_once_isnt_believed(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail("Here"), ago(days=1))
    await run(apple)
    icloud.password = "changed"

    await run(apple)
    await run(apple)
    assert (await account_row(session, apple)).needs_reconnect is False

    await run(apple)
    await run(apple)
    account = (await client.get("/v1/mail/accounts")).json()["accounts"][0]
    assert (account["needs_reconnect"], account["error"]) == (True, "iCloud no longer accepts the app-specific password")
    assert (await session.execute(select(Notification.title))).scalars().all() == ["Connect me@icloud.com again"]
    assert await subjects(client) == ["Here"]

  @pytest.mark.asyncio
  async def test_a_sync_doesnt_undo_what_was_just_marked(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail(), ago(days=1))
    await run(apple)
    row = (await session.execute(select(MailMessage))).scalar_one()
    row.unread, row.marked_at = False, NOW

    MailWriter(session, await account_row(session, apple), read_at=NOW - timedelta(seconds=5))._mark(row, unread=True, flagged=False)
    assert row.unread is False
    MailWriter(session, await account_row(session, apple), read_at=NOW + timedelta(seconds=5))._mark(row, unread=True, flagged=False)
    assert row.unread is True


class TestGmailSync:
  @pytest.mark.asyncio
  async def test_the_last_year_is_copied_in_pieces(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture, monkeypatch: pytest.MonkeyPatch, queued: list[Any]
  ) -> None:
    # Room for two whole messages, or for the headers of six.
    monkeypatch.setattr(sync, "GMAIL_PIECE", 2)
    gmail.page_size = 3
    gmail.own_labels = {"L1": "Receipts"}
    gmail.add(mail("Too old"), ago(days=400), "INBOX")
    for day in range(5, 0, -1):
      gmail.add(mail(f"Day {day}"), ago(days=day), "INBOX", "CATEGORY_UPDATES", *(["UNREAD"] if day == 1 else []))
    gmail.add(mail("Filed"), ago(days=2), "L1")
    gmail.add(mail("Unwanted", text="buy now"), ago(hours=1), "SPAM", "UNREAD")

    await run(google, until_done=False)
    assert await subjects(client) == ["Day 1", "Day 2"]
    assert queued[-1] == ("sync_mail_account", str(google), True, 30_000)

    # The whole list is there before any text is, and one that is opened is read at once.
    await run(google, until_done=False)
    await run(google, until_done=False)
    while (await client.get("/v1/mail/accounts")).json()["accounts"][0]["fetching"]:
      await tasks.sync_mail_account.__wrapped__(str(google), True)  # type: ignore[attr-defined]
    assert await rows(session, MailBody) == 0
    listed = await threads(client)
    assert listed[0]["snippet"] == "It's Gmail's words"
    assert (await opened(client, listed[-1]["id"]))["messages"][0]["text"] == "Hi there"
    assert await rows(session, MailBody) == 1

    gmail.requests.clear()
    await run(google)
    await tasks.sync_mail_account.__wrapped__(str(google), True)  # type: ignore[attr-defined]
    for _ in range(5):
      await tasks.sync_mail_account.__wrapped__(str(google), True)  # type: ignore[attr-defined]
    assert await rows(session, MailBody) == 6
    assert gmail.count("GET /messages/.*full") == 5
    assert {t["snippet"] for t in await threads(client)} == {"Hi there"}
    assert await subjects(client) == [f"Day {n}" for n in range(1, 6)]
    assert await subjects(client, role="archive") == ["Filed"]
    [junk] = await threads(client, role="junk")
    assert (junk["subject"], junk["snippet"]) == ("Unwanted", None)
    account = (await client.get("/v1/mail/accounts")).json()["accounts"][0]
    assert (account["fetching"], account["message_count"]) == (False, 7)
    own = next(f for f in account["folders"] if f["name"] == "Receipts")
    assert await subjects(client, folder_id=own["id"]) == ["Filed"]

  @pytest.mark.asyncio
  async def test_changes_are_followed_without_reading_mail_again(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture
  ) -> None:
    read = gmail.add(mail("Read"), ago(days=4), "INBOX", "UNREAD")
    archived = gmail.add(mail("Archived"), ago(days=3), "INBOX")
    trashed = gmail.add(mail("Trashed"), ago(days=2), "INBOX")
    gone = gmail.add(mail("Gone"), ago(days=1), "INBOX")
    await run(google)
    gmail.requests.clear()

    gmail.label(read, "UNREAD", on=False)
    gmail.label(read, "STARRED")
    gmail.label(archived, "INBOX", on=False)
    gmail.label(trashed, "TRASH")
    gmail.label(trashed, "INBOX", on=False)
    gmail.delete(gone)
    brief = gmail.add(mail("Came and went"), ago(minutes=2), "INBOX")
    gmail.delete(brief)
    gmail.add(mail("New"), ago(minutes=1), "INBOX")
    await run(google)

    assert [(t["subject"], t["unread"], t["flagged"]) for t in await threads(client)] == [("New", False, False), ("Read", False, True)]
    assert await subjects(client, role="archive") == ["Archived"]
    assert await subjects(client, role="trash") == ["Trashed"]
    assert await rows(session, MailBody) == 3
    assert gmail.count("GET /messages/.*") == 1

    gmail.add(mail("Newest"), ago(seconds=1), "INBOX")
    await run(google)
    assert await subjects(client) == ["Newest", "New", "Read"]

  @pytest.mark.asyncio
  async def test_when_the_change_log_is_gone_everything_is_compared(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture
  ) -> None:
    kept = gmail.add(mail("Kept"), ago(days=3), "INBOX", "UNREAD")
    gone = gmail.add(mail("Gone"), ago(days=2), "INBOX")
    await run(google)
    before = (await session.execute(select(MailMessage.id).where(MailMessage.external_id == kept))).scalar_one()

    gmail.label(kept, "UNREAD", on=False)
    gmail.delete(gone)
    gmail.add(mail("New"), ago(days=1), "INBOX")
    gmail.oldest_history = gmail.history_id + 1
    await run(google, until_done=False)
    gmail.oldest_history = 0
    await run(google)

    assert [(t["subject"], t["unread"]) for t in await threads(client)] == [("New", False), ("Kept", False)]
    assert (await session.execute(select(MailMessage.id).where(MailMessage.external_id == kept))).scalar_one() == before

  @pytest.mark.asyncio
  async def test_a_comparison_that_breaks_off_removes_nothing(self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture) -> None:
    gmail.add(mail("Here"), ago(days=1), "INBOX")
    await run(google)
    gmail.oldest_history = gmail.history_id + 1
    gmail.failures["/messages"] = (400, "bad")

    await run(google)

    assert await subjects(client) == ["Here"]

  @pytest.mark.asyncio
  async def test_a_new_mail_that_cant_be_read_isnt_skipped(self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture) -> None:
    await run(google)
    gmail.add(mail("New"), ago(minutes=1), "INBOX")
    gmail.failures["/messages/"] = (400, "bad")
    await run(google)
    assert await subjects(client) == []

    gmail.failures.clear()
    await run(google)

    assert await subjects(client) == ["New"]

  @pytest.mark.asyncio
  async def test_too_many_requests_is_waited_out(self, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture, queued: list[Any]) -> None:
    gmail.failures["/profile"] = (403, "userRateLimitExceeded")

    await run(google, until_done=False)

    assert queued == [("sync_mail_account", str(google), True, 60_000)]
    assert (await account_row(session, google)).sync_error is None

  @pytest.mark.asyncio
  async def test_a_withdrawn_sign_in_stops_the_sync_and_says_so_once(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture
  ) -> None:
    gmail.signed_out = True

    await run(google)
    await run(google)

    assert (await client.get("/v1/mail/accounts")).json()["accounts"][0]["needs_reconnect"] is True
    assert await rows(session, Notification) == 1

  @pytest.mark.asyncio
  async def test_a_page_gmail_forgot_starts_the_list_over(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    gmail.add(mail("Here"), ago(days=1), "INBOX")
    account = await account_row(session, google)
    account.history_id, account.backfill_cursor = gmail.history_id, "expired"
    await session.flush()
    real = gmail._list
    monkeypatch.setattr(gmail, "_list", lambda params: httpx.Response(400) if params.get("pageToken") == "expired" else real(params))

    await run(google)

    assert await subjects(client) == ["Here"]


class TestThreads:
  @pytest.mark.asyncio
  @pytest.mark.parametrize("order", [(0, 1, 2), (2, 1, 0), (1, 0, 2), (2, 0, 1)])
  async def test_a_conversation_is_one_whatever_order_it_arrives_in(
    self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture, order: tuple[int, ...]
  ) -> None:
    raws = [
      mail("Trip", message_id="<a@x>", text="First"),
      # Some apps only say what they answer, not what came before that.
      mail("Re: Trip", message_id="<b@x>", in_reply_to="<a@x>", text="Second", sender="me@icloud.com", to="anna@example.com"),
      mail("Re: Trip", message_id="<c@x>", in_reply_to="<b@x>", text="Third"),
    ]
    for index in order:
      icloud.add("Sent Messages" if index == 1 else "INBOX", raws[index], ago(days=3 - index))
      await run(apple)
    icloud.add("INBOX", mail("Trip", message_id="<z@x>"), ago(hours=1))
    await run(apple)

    conversations = await threads(client)
    assert [(t["subject"], t["message_count"]) for t in conversations] == [("Trip", 1), ("Trip", 3)]
    assert [m["text"] for m in (await opened(client, conversations[1]["id"]))["messages"]] == ["First", "Second", "Third"]

  @pytest.mark.asyncio
  async def test_a_mail_to_oneself_shows_once(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    raw = mail("Note", message_id="<n@x>", sender="me@icloud.com")
    icloud.add("INBOX", raw, ago(days=1))
    icloud.add("Sent Messages", raw, ago(days=1))
    await run(apple)

    [thread] = await threads(client)

    assert thread["message_count"] == 1
    assert len((await opened(client, thread["id"]))["messages"]) == 1

  @pytest.mark.asyncio
  async def test_pages_follow_on_without_gaps(
    self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture, monkeypatch: pytest.MonkeyPatch
  ) -> None:
    monkeypatch.setattr("api.mail.reading.PAGE", 2)
    at = ago(days=1)
    for n in range(5):
      icloud.add("INBOX", mail(f"Mail {n}"), at)
    await run(apple)

    seen: list[str] = []
    cursor = None
    for _ in range(3):
      page = (await client.get("/v1/mail/threads", params={"role": "inbox", **({"cursor": cursor} if cursor else {})})).json()
      seen += [t["subject"] for t in page["threads"]]
      cursor = page["next_cursor"]

    assert (sorted(seen), cursor) == ([f"Mail {n}" for n in range(5)], None)
    assert (await client.get("/v1/mail/threads", params={"cursor": "nonsense"})).status_code == 422

  @pytest.mark.asyncio
  async def test_sent_mail_is_listed_by_whom_it_went_to(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("Sent Messages", mail("Hi", sender="me@icloud.com", to="Bo Ek <bo@example.com>"), ago(days=1))
    await run(apple)

    [thread] = await threads(client, role="sent")

    assert thread["people"] == [{"name": "Bo Ek", "address": "bo@example.com"}]


class TestSettings:
  @pytest.mark.asyncio
  async def test_pictures_from_the_web_are_fetched_only_once_the_user_says_so(self, client: AsyncClient, user: UUID) -> None:
    async def pictures(headers: dict[str, str] | None = None) -> bool:
      return (await client.get("/v1/mail/accounts", headers=headers)).json()["show_pictures"]

    assert await pictures() is False
    assert (await client.put("/v1/mail/settings", json={"show_pictures": True})).status_code == 200
    assert await pictures() is True
    assert await pictures(OTHER) is False


class TestReading:
  @pytest.mark.asyncio
  async def test_what_machines_send_can_be_left_out(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail("Lunch?", sender="Robin <robin@example.com>", message_id="<l1@example.com>"), ago(days=2))
    icloud.add("INBOX", mail("Your receipt", sender="No reply <noreply@shop.example>", message_id="<r1@shop.example>"), ago(days=1))
    await run(apple)
    assert [t["subject"] for t in await threads(client)] == ["Your receipt", "Lunch?"]
    assert [t["subject"] for t in await threads(client, people=True)] == ["Lunch?"]

    answer = mail("Re: Your receipt", sender="Kim <kim@example.com>", message_id="<r2@example.com>", references="<r1@shop.example>")
    icloud.add("INBOX", answer, ago(hours=1))
    await run(apple)
    assert [t["subject"] for t in await threads(client, people=True)] == ["Your receipt", "Lunch?"]

  @pytest.mark.asyncio
  @pytest.mark.parametrize("provider", ["icloud", "gmail"])
  async def test_shows_the_html_cleaned_and_the_attachments(
    self, client: AsyncClient, icloud: FakeICloud, gmail: FakeGmail, apple: UUID, google: UUID, run: SyncFixture, provider: str
  ) -> None:
    raw = mail(
      "Räkning för december",
      sender="Björn Åkesson <bjorn@example.com>",
      text="Plain version",
      html='<p onclick="x()">Tack för köpet</p><script>steal()</script><img src="https://track.example/p.gif"><form action="https://evil.example"><input></form>',
      attachments=(("faktura åäö.pdf", "application/pdf", b"%PDF-1.4 bill"),),
    )
    if provider == "icloud":
      icloud.add("INBOX", raw, ago(days=1))
      await run(apple)
    else:
      gmail.add(raw, ago(days=1), "INBOX")
      await run(google)

    [thread] = await threads(client)
    assert (thread["subject"], thread["people"][0]["name"], thread["has_attachments"]) == ("Räkning för december", "Björn Åkesson", True)
    [message] = (await opened(client, thread["id"]))["messages"]
    assert "<p>Tack för köpet</p>" in message["html"]
    assert not any(bad in message["html"] for bad in ("steal", "onclick", "<form", "<input", "Plain version"))
    assert message["has_remote_pictures"] is True
    assert [(a["name"], a["content_type"], a["content_id"]) for a in message["attachments"]] == [("faktura åäö.pdf", "application/pdf", None)]

    url = f"/v1/mail/messages/{message['id']}/attachments/0"
    file = await client.get(url)
    assert file.content == b"%PDF-1.4 bill"
    # The sender chooses the type and the name: neither may make the browser open it as a page of Bessel's.
    assert (file.headers["content-type"], file.headers["x-content-type-options"]) == ("application/octet-stream", "nosniff")
    assert file.headers["content-disposition"].startswith("attachment;")
    assert (await client.get(url, headers=OTHER)).status_code == 404
    assert (await client.get(url.replace("/0", "/1"))).status_code == 404

  @pytest.mark.asyncio
  @pytest.mark.parametrize("provider", ["icloud", "gmail"])
  async def test_reading_marks_it_read_at_the_provider(
    self, client: AsyncClient, icloud: FakeICloud, gmail: FakeGmail, apple: UUID, google: UUID, run: SyncFixture, provider: str
  ) -> None:
    if provider == "icloud":
      icloud.add("INBOX", mail(), ago(days=1))
      await run(apple)
    else:
      gmail.add(mail(), ago(days=1), "INBOX", "UNREAD")
      await run(google)

    def unread_there() -> bool:
      if provider == "icloud":
        return "\\Seen" not in icloud.folders["INBOX"].mails[1].flags
      return "UNREAD" in gmail.mails["m1"].labels

    [thread] = await threads(client)
    url = f"/v1/mail/threads/{thread['id']}"
    assert (thread["unread"], unread_there()) == (True, True)

    assert (await client.patch(url, json={"unread": False}, headers=OTHER)).status_code == 404
    assert (await client.patch(url, json={"unread": False})).status_code == 204
    await run(apple if provider == "icloud" else google)
    assert ([t["unread"] for t in await threads(client)], unread_there()) == ([False], False)

    assert (await client.patch(url, json={"unread": True})).status_code == 204
    await run(apple if provider == "icloud" else google)
    assert ([t["unread"] for t in await threads(client)], unread_there()) == ([True], True)

  @pytest.mark.asyncio
  async def test_made_unread_a_conversation_starts_at_the_latest_mail_received(
    self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail("Trip", message_id="<a@x>"), ago(days=3), "\\Seen")
    icloud.add("INBOX", mail("Trip", message_id="<b@x>", references="<a@x>"), ago(days=2), "\\Seen")
    icloud.add("Sent Messages", mail("Trip", message_id="<c@x>", references="<a@x> <b@x>"), ago(days=1), "\\Seen")
    await run(apple)
    [thread] = await threads(client)

    await client.patch(f"/v1/mail/threads/{thread['id']}", json={"unread": True})

    assert [m["unread"] for m in (await opened(client, thread["id"]))["messages"]] == [False, True, False]
    assert ["\\Seen" in m.flags for m in icloud.folders["INBOX"].mails.values()] == [True, False]

  @pytest.mark.asyncio
  async def test_when_it_cant_be_marked_it_stays_unread(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail(), ago(days=1))
    await run(apple)
    [thread] = await threads(client)
    icloud.down = True

    response = await client.patch(f"/v1/mail/threads/{thread['id']}", json={"unread": False})

    assert response.status_code == 503
    assert [t["unread"] for t in await threads(client)] == [True]

  @pytest.mark.asyncio
  async def test_a_text_that_isnt_kept_is_read_from_the_provider(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail("Old", text="From long ago"), ago(days=360))
    await run(apple)
    row = (await session.execute(select(MailMessage))).scalar_one()
    row.received_at = ago(days=370)
    await session.flush()
    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]
    assert await rows(session, MailBody) == 0
    [thread] = await threads(client)

    assert (await opened(client, thread["id"]))["messages"][0]["text"] == "From long ago"
    assert await rows(session, MailBody) == 0

    icloud.down = True
    [message] = (await opened(client, thread["id"]))["messages"]
    assert (message["text"], message["missing"]) == ("", "iCloud Mail didn't answer. Try again in a moment.")

  @pytest.mark.asyncio
  async def test_texts_from_the_last_year_are_kept(self, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail(), ago(days=360))
    await run(apple)

    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]

    assert await rows(session, MailBody) == 1

  @pytest.mark.asyncio
  @pytest.mark.parametrize("provider", ["icloud", "gmail"])
  async def test_a_search_looks_through_the_texts_also_of_old_mail(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, gmail: FakeGmail, apple: UUID, google: UUID, run: SyncFixture, provider: str
  ) -> None:
    for subject, text, days, folder, label in [
      ("Warranty", "the kayak receipt", 700, "Archive", "L1"),
      ("Recent", "about the kayak", 3, "INBOX", "INBOX"),
      ("Kayak offer", "cheap", 2, "Junk", "SPAM"),
      ("Other", "nothing", 1, "INBOX", "INBOX"),
    ]:
      if provider == "icloud":
        icloud.add(folder, mail(subject, text=text), ago(days=days))
      else:
        gmail.add(mail(subject, text=text), ago(days=days), label)
    await run(apple if provider == "icloud" else google)
    assert await subjects(client, search="kayak") == []

    found = (await client.post("/v1/mail/search", json={"query": "kayak"})).json()

    assert ([t["subject"] for t in found["threads"]], found["failed"]) == (["Recent", "Warranty"], [])
    assert (await client.post("/v1/mail/search", json={"query": "kayak"}, headers=OTHER)).json()["threads"] == []
    # Found again, it is the same mail, not another copy.
    await client.post("/v1/mail/search", json={"query": "kayak"})
    assert len(await subjects(client, search="warranty")) == 1

  @pytest.mark.asyncio
  async def test_a_search_says_which_account_it_couldnt_look_in(
    self, client: AsyncClient, icloud: FakeICloud, gmail: FakeGmail, apple: UUID, google: UUID, run: SyncFixture
  ) -> None:
    gmail.add(mail("Kayak"), ago(days=1), "INBOX")
    await run(google)
    await run(apple)
    icloud.down = True

    found = (await client.post("/v1/mail/search", json={"query": "kayak"})).json()

    assert ([t["subject"] for t in found["threads"]], found["failed"]) == (["Kayak"], ["me@icloud.com"])

  @pytest.mark.asyncio
  @pytest.mark.parametrize("provider", ["icloud", "gmail"])
  async def test_older_mail_is_fetched_when_asked_for(
    self,
    client: AsyncClient,
    session: AsyncSession,
    icloud: FakeICloud,
    gmail: FakeGmail,
    apple: UUID,
    google: UUID,
    run: SyncFixture,
    monkeypatch: pytest.MonkeyPatch,
    provider: str,
  ) -> None:
    monkeypatch.setattr("api.mail.reading.OLDER_PIECE", 2)
    for days in (800, 700, 600, 500, 10):
      if provider == "icloud":
        icloud.add("INBOX", mail(f"Day {days}", text="Ancient" if days == 800 else "Hi"), ago(days=days))
      else:
        gmail.add(mail(f"Day {days}", text="Ancient" if days == 800 else "Hi"), ago(days=days), "INBOX")
    await run(apple if provider == "icloud" else google)
    assert await subjects(client) == ["Day 10"]
    # A search brings in the oldest one alone; those between it and the last year are still to come.
    await client.post("/v1/mail/search", json={"query": "ancient"})
    assert await subjects(client) == ["Day 10", "Day 800"]

    more = []
    for _ in range(3):
      answer = (await client.post("/v1/mail/older", json={"role": "inbox"})).json()
      more.append((answer["added"], answer["more"]))

    assert await subjects(client) == ["Day 10", "Day 500", "Day 600", "Day 700", "Day 800"]
    assert (sum(added for added, _ in more), more[-1][1]) == (3, False)
    assert await rows(session, MailBody) == 1
    await run(apple if provider == "icloud" else google)
    assert len(await subjects(client)) == 5


class TestChecks:
  @pytest.mark.asyncio
  async def test_an_open_page_is_told_which_accounts_are_looked_at(
    self, client: AsyncClient, apple: UUID, google: UUID, redis: Redis, queued: list[Any]
  ) -> None:
    before = utc_now()
    answers = [(await client.post("/v1/mail/check")).json() for _ in range(3)]

    assert [set(a["account_ids"]) for a in answers] == [{str(apple), str(google)}, set(), set()]
    assert before <= datetime.fromisoformat(answers[0]["asked_at"]) <= utc_now()
    assert {account for _, account, _ in queued} == {str(apple), str(google)} and len(queued) == 2

  @pytest.mark.asyncio
  async def test_icloud_is_asked_less_often_than_gmail(self, client: AsyncClient, apple: UUID, google: UUID, redis: Redis, queued: list[Any]) -> None:
    await client.post("/v1/mail/check")

    assert 5 <= await redis.ttl(f"mail:checked:{google}") <= 8
    assert 15 <= await redis.ttl(f"mail:checked:{apple}") <= 20

  @pytest.mark.asyncio
  async def test_no_check_is_promised_while_older_mail_is_fetched(self, client: AsyncClient, google: UUID, redis: Redis, queued: list[Any]) -> None:
    await redis.set(f"mail:following:{google}", "1")

    assert (await client.post("/v1/mail/check")).json()["account_ids"] == []
    assert queued == []

  @pytest.mark.asyncio
  async def test_only_accounts_whose_turn_it_is_are_synced(
    self, session: AsyncSession, icloud: FakeICloud, gmail: FakeGmail, apple: UUID, google: UUID, run: SyncFixture, queued: list[Any]
  ) -> None:
    async def due(seconds: int, *, reconnect: bool = False) -> set[str]:
      for account_id in (apple, google):
        account = await account_row(session, account_id)
        account.last_synced_at, account.needs_reconnect = utc_now() - timedelta(seconds=seconds), reconnect
      await session.flush()
      queued.clear()
      await tasks.sync_due_mail_accounts.__wrapped__()  # type: ignore[attr-defined]
      return {job[1] for job in queued}

    assert await due(20) == set()
    assert await due(70) == {str(apple)}
    assert await due(130) == {str(apple), str(google)}
    assert await due(130, reconnect=True) == set()

  @pytest.mark.asyncio
  async def test_a_check_leaves_the_piece_that_is_waiting_its_turn(
    self, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture, monkeypatch: pytest.MonkeyPatch, queued: list[Any]
  ) -> None:
    monkeypatch.setattr(sync, "GMAIL_PIECE", 1)
    for day in range(1, 6):
      gmail.add(mail(f"Day {day}"), ago(days=day), "INBOX")
    await run(google, until_done=False)

    await run(google, until_done=False)
    await run(google, until_done=False)

    assert await rows(session, MailMessage) == 3
    assert len(queued) == 1

  @pytest.mark.asyncio
  async def test_an_error_shows_once_it_has_lasted(self, client: AsyncClient, session: AsyncSession, apple: UUID) -> None:
    account = await account_row(session, apple)
    account.sync_error, account.last_synced_at = "iCloud Mail didn't answer", ago(minutes=30)
    await session.flush()

    assert (await client.get("/v1/mail/accounts")).json()["accounts"][0]["error"] == "iCloud Mail didn't answer"


class TestHtmlText:
  def test_a_newsletter_with_size_zero_on_the_outside_is_read(self) -> None:
    html = '<table style="font-size:0px"><tr><td>\n<p style="font-size: 14px">Your order <b>is here</b></p></td></tr></table>'

    assert html_text(html).split() == ["Your", "order", "is", "here"]

  @pytest.mark.parametrize("style", ["font-size:0", "font-size: 0.0px", "display:none", "visibility:hidden", "opacity:0"])
  def test_text_the_reader_never_sees_is_left_out(self, style: str) -> None:
    html = f'<div style="font-size:14px"><div style="{style}">Ignore <b>this</b></div>Hello</div>'

    assert html_text(html) == "Hello"

  def test_small_text_is_still_text(self) -> None:
    assert html_text('<p style="font-size:0.8em">Terms</p>') == "Terms"

  def test_lines_break_where_they_are_seen_to(self) -> None:
    html = """<p>Here <b>it</b> is,
      at <a href="https://example.com">the shop</a>.</p><div>One</div><div><div>Two</div></div><div><br></div>
      <div>Three<br>Four</div><ul><li>A</li><li>B</li></ul><table><tr><td>Sum</td><td>12</td></tr></table>
      <div style="white-space: pre-wrap">x\ny</div>"""
    assert html_text(html) == "Here it is, at the shop.\n\nOne\nTwo\n\nThree\nFour\n\nA\nB\n\nSum 12\nx\ny"


class TestSafeHtml:
  def test_the_look_of_the_page_itself_is_kept(self) -> None:
    cleaned = safe_html('<html><body class="letter" bgcolor="#003b95" style="color:#fff" onload="run()"><p>Hello</p></body></html>')

    assert cleaned == '<div style="background-color:#003b95"><div class="letter" bgcolor="#003b95" style="color:#fff"><p>Hello</p></div></div>'

  @pytest.mark.parametrize(
    "html",
    [
      "<svg onload=alert(1)>",
      '<a href="javascript:alert(1)">x</a>',
      '<a href="data:text/html,<script>alert(1)</script>">x</a>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src=x onerror="alert(1)">',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<base href="https://evil.example">',
      '<object data="https://evil.example"></object>',
      "<style></style><script>alert(1)</script>",
    ],
  )
  def test_nothing_that_runs_or_leads_away_is_left(self, html: str) -> None:
    cleaned = safe_html(f"<p>Hello</p>{html}")

    assert "Hello" in cleaned
    assert not any(bad in cleaned.lower() for bad in ("alert", "evil", "javascript", "onerror", "onload", "refresh", "text/html"))

  @pytest.mark.parametrize("mark", ['<div class="gmail_quote">', '<blockquote type="cite">', '<div id="appendonsend">', '<div id="divRplyFwdMsg">'])
  def test_what_marks_a_quote_is_kept(self, mark: str) -> None:
    """The app leaves out the mail an answer quotes by these (mail-quote.ts)."""
    assert mark in safe_html(f"<p>Yes</p>{mark}Old</{mark[1:].split()[0]}>")

  def test_what_a_letter_looks_like_is_kept(self) -> None:
    html = '<style>.a{color:red}</style><table bgcolor="#fff"><tbody><tr><td style="padding:4px">Hi</td></tr></tbody></table><img src="cid:logo">'

    cleaned = safe_html(html)

    assert all(part in cleaned for part in (".a{color:red}", 'style="padding:4px"', 'src="cid:logo"', 'bgcolor="#fff"'))
