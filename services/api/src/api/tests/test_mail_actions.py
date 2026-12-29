# The fixtures of test_mail.py are used by name.
# ruff: noqa: F401, F811
"""Mail: moving, writing and sending. All names and addresses are made up."""

import smtplib
from collections.abc import Awaitable, Callable
from email import message_from_bytes, policy
from email.message import EmailMessage
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from api.common.utils import utc_now
from api.mail import tasks
from api.mail.messages import Address
from api.mail.provider import Content
from api.mail.writing import Letter, Original, write
from api.models.mail import MailAccount, MailBody, MailFile, MailMessage, MailOutgoing, OutgoingStatus
from api.models.notification import Notification
from api.postgres import AsyncSession
from api.tests.mail_fakes import FakeGmail, FakeICloud, FakeSmtp, mail
from api.tests.test_mail import (
  OTHER,
  SyncFixture,
  account_row,
  ago,
  apple,
  configured,
  gmail,
  google,
  icloud,
  opened,
  queued,
  redis,
  rows,
  run,
  subjects,
  threads,
  user,
)
from httpx import AsyncClient
from pytest_mock import MockerFixture
from sqlalchemy import select, update

pytestmark = pytest.mark.asyncio

ANNA = {"name": "Anna Berg", "address": "anna@example.com"}


@pytest.fixture
def smtp(monkeypatch: pytest.MonkeyPatch, icloud: FakeICloud) -> FakeSmtp:
  server = FakeSmtp(icloud.password)
  monkeypatch.setattr(smtplib, "SMTP", server.connection)
  return server


type SendFixture = Callable[[], Awaitable[None]]


@pytest.fixture
def send(session: AsyncSession, run: SyncFixture, queued: list[Any], mocker: MockerFixture) -> SendFixture:
  """Lets the ten seconds pass, for everything that waits, and runs the job as the worker does."""
  mocker.patch("api.mail.sending.enqueue_job", lambda *args, **options: queued.append((*args, options.get("delay"))))

  async def go() -> None:
    await session.execute(update(MailOutgoing).where(MailOutgoing.status == OutgoingStatus.waiting).values(send_at=utc_now()))
    for outgoing_id in (await session.execute(select(MailOutgoing.id))).scalars().all():
      await tasks.send_waiting_mail.__wrapped__(str(outgoing_id))  # type: ignore[attr-defined]
    session.expunge_all()

  return go


async def move(client: AsyncClient, thread_id: str, to: str) -> list[dict[str, Any]]:
  response = await client.post(f"/v1/mail/threads/{thread_id}/move", json={"to": to})
  assert response.status_code == 200, response.text
  return response.json()["moved"]


async def put_back(client: AsyncClient, moved: list[dict[str, Any]]) -> None:
  assert (await client.post("/v1/mail/put-back", json={"moved": moved})).status_code == 204


async def write_mail(client: AsyncClient, account: UUID, status: int = 201, **letter: Any) -> dict[str, Any]:
  response = await client.post("/v1/mail/outgoing", json={"account_id": str(account), "to": [ANNA], "subject": "Hello", "text": "Hi Anna", **letter})
  assert response.status_code == status, response.text
  return response.json()


async def outgoing(client: AsyncClient) -> list[dict[str, Any]]:
  return (await client.get("/v1/mail/outgoing")).json()["outgoing"]


def parsed(raw: bytes) -> EmailMessage:
  return message_from_bytes(raw, policy=policy.default)  # type: ignore[arg-type,return-value]


def bodies(message: EmailMessage) -> tuple[str, str]:
  return tuple(message.get_body((kind,)).get_content() for kind in ("plain", "html"))  # type: ignore[union-attr,return-value]


class TestMoveICloud:
  @pytest.mark.parametrize(("to", "folder"), [("archive", "Archive"), ("trash", "Deleted Messages"), ("junk", "Junk")])
  async def test_moves_at_icloud_and_back_again(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, apple: UUID, run: SyncFixture, to: str, folder: str
  ) -> None:
    icloud.add("INBOX", mail("Move me", text="All of it"), ago(days=1), "\\Seen")
    other = icloud.add("INBOX", mail("Leave me"), ago(days=2), "\\Deleted")
    icloud.add("INBOX", mail("Stay"), ago(days=3))
    await run(apple)
    thread = (await threads(client))[0]

    moved = await move(client, thread["id"], to)

    assert await subjects(client) == ["Stay"]
    assert [t["id"] for t in await threads(client, role=to)] == [thread["id"]]
    assert len(icloud.folders[folder].mails) == 1
    # What another app has marked for removal isn't ours to remove.
    assert other in icloud.folders["INBOX"].mails
    icloud.commands.clear()
    await run(apple)
    assert [t["id"] for t in await threads(client, role=to)] == [thread["id"]]
    assert await rows(session, MailMessage) == 2

    await put_back(client, moved)
    await run(apple)

    [back, _] = await threads(client)
    assert (back["id"], back["subject"], back["snippet"]) == (thread["id"], "Move me", "All of it")
    assert not icloud.folders[folder].mails

  async def test_the_conversation_goes_to_the_trash_and_each_mail_back_to_its_folder(
    self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture
  ) -> None:
    icloud.add("INBOX", mail("Trip", message_id="<1@x>"), ago(days=2))
    icloud.add("Sent Messages", mail("Re: Trip", sender="me@icloud.com", references="<1@x>", message_id="<2@x>"), ago(days=1))
    await run(apple)
    [thread] = await threads(client)

    await move(client, thread["id"], "trash")
    assert len(icloud.folders["Deleted Messages"].mails) == 2

    # Not by undoing, but from the trash itself.
    await move(client, thread["id"], "inbox")
    assert [len(icloud.folders[f].mails) for f in ("INBOX", "Sent Messages", "Deleted Messages")] == [1, 1, 0]

  async def test_archiving_leaves_sent_mail_where_it_is(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail("Trip", message_id="<1@x>"), ago(days=2))
    icloud.add("Sent Messages", mail("Re: Trip", sender="me@icloud.com", references="<1@x>"), ago(days=1))
    await run(apple)
    [thread] = await threads(client)
    assert (await opened(client, thread["id"]))["roles"] == ["inbox", "sent"]
    assert len(await move(client, thread["id"], "archive")) == 1
    assert (await opened(client, thread["id"]))["roles"] == ["archive", "sent"]
    # Done already: nothing more to move.
    assert await move(client, thread["id"], "archive") == []

  async def test_an_archive_is_made_when_there_is_none(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    del icloud.folders["Archive"]
    icloud.add("INBOX", mail("Keep"), ago(days=1))
    await run(apple)
    await move(client, (await threads(client))[0]["id"], "archive")
    await run(apple)
    assert await subjects(client, role="archive") == ["Keep"]
    assert len(icloud.folders["Archive"].mails) == 1

  async def test_nothing_is_lost_when_it_breaks_halfway(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail("Precious"), ago(days=1))
    await run(apple)
    [thread] = await threads(client)
    icloud.breaks_before_expunge = True

    response = await client.post(f"/v1/mail/threads/{thread['id']}/move", json={"to": "archive"})

    assert response.status_code == 503
    assert len(icloud.folders["Archive"].mails) == 1
    icloud.breaks_before_expunge = False
    await run(apple)
    assert await subjects(client, role="archive") == ["Precious"]


class TestMoveGmail:
  async def test_labels_change_and_come_back_exactly(self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture) -> None:
    gmail.own_labels = {"L1": "Trips"}
    first = gmail.add(mail("Trip"), ago(days=2), "INBOX", "L1", "UNREAD", thread="t")
    sent = gmail.add(mail("Re: Trip", sender="me@gmail.com"), ago(days=1), "SENT", thread="t")
    await run(google)
    [thread] = await threads(client)

    moved = await move(client, thread["id"], "trash")
    assert gmail.mails[first].labels == {"TRASH", "L1", "UNREAD"}
    assert gmail.mails[sent].labels == {"TRASH", "SENT"}
    assert await subjects(client) == []
    assert len(await threads(client, role="trash")) == 1

    await put_back(client, moved)
    assert gmail.mails[first].labels == {"INBOX", "L1", "UNREAD"}
    assert gmail.mails[sent].labels == {"SENT"}
    await run(google)
    assert (await threads(client))[0]["message_count"] == 2

    await move(client, thread["id"], "archive")
    assert gmail.mails[first].labels == {"L1", "UNREAD"}
    assert await subjects(client) == []
    await move(client, thread["id"], "inbox")
    assert "INBOX" in gmail.mails[first].labels
    assert gmail.mails[sent].labels == {"SENT"}

  async def test_out_of_the_trash_the_users_own_mail_doesnt_land_in_the_inbox(
    self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture
  ) -> None:
    first = gmail.add(mail("Trip"), ago(days=2), "INBOX", thread="t")
    sent = gmail.add(mail("Re: Trip", sender="me@gmail.com"), ago(days=1), "SENT", thread="t")
    await run(google)
    [thread] = await threads(client)
    await move(client, thread["id"], "trash")
    await move(client, thread["id"], "inbox")
    assert (gmail.mails[first].labels, gmail.mails[sent].labels) == ({"INBOX"}, {"SENT"})

  async def test_when_gmail_refuses_the_mail_stays(self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture) -> None:
    gmail.add(mail("Here"), ago(days=1), "INBOX")
    await run(google)
    gmail.failures["/messages/batchModify"] = (400, "bad")
    response = await client.post(f"/v1/mail/threads/{(await threads(client))[0]['id']}/move", json={"to": "archive"})
    assert response.status_code == 503
    assert await subjects(client) == ["Here"]

  async def test_a_deleted_mails_text_is_kept_only_until_the_night(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture
  ) -> None:
    gmail.add(mail("Gone"), ago(days=1), "INBOX")
    await run(google)
    await move(client, (await threads(client))[0]["id"], "trash")
    await run(google)
    assert await rows(session, MailBody) == 1
    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]
    assert await rows(session, MailBody) == 0
    assert (await threads(client, role="trash"))[0]["snippet"] is None


class TestSendICloud:
  async def test_waits_ten_seconds_and_is_sent_once(
    self, client: AsyncClient, icloud: FakeICloud, smtp: FakeSmtp, apple: UUID, send: SendFixture, queued: list[Any]
  ) -> None:
    written = await write_mail(client, apple, cc=[{"address": "cc@example.com"}], bcc=[{"address": "hidden@example.com"}, ANNA])
    assert (written["status"], written["seconds_left"]) == ("waiting", 10)
    assert queued == [("send_mail", written["id"], 10_000)]
    await tasks.send_waiting_mail.__wrapped__(written["id"])  # type: ignore[attr-defined]
    assert smtp.sent == []

    await send()
    await send()

    [(sender, recipients, raw)] = smtp.sent
    assert (sender, recipients) == ("me@icloud.com", ["anna@example.com", "cc@example.com", "hidden@example.com"])
    assert b"hidden@example.com" not in raw
    message = parsed(raw)
    assert (message["to"], message["cc"], message["subject"]) == ("Anna Berg <anna@example.com>", "cc@example.com", "Hello")
    assert [m.raw for m in icloud.folders["Sent Messages"].mails.values()] == [raw]
    assert queued[-1] == ("sync_mail_account", str(apple), None)

  async def test_called_back_it_is_never_sent(self, client: AsyncClient, smtp: FakeSmtp, apple: UUID, send: SendFixture) -> None:
    written = await write_mail(client, apple)
    assert (await client.delete(f"/v1/mail/outgoing/{written['id']}")).status_code == 204
    await send()
    assert smtp.sent == []
    assert await outgoing(client) == []

  async def test_once_sent_it_cant_be_called_back(self, client: AsyncClient, smtp: FakeSmtp, apple: UUID, send: SendFixture, run: SyncFixture) -> None:
    written = await write_mail(client, apple)
    await send()
    response = await client.delete(f"/v1/mail/outgoing/{written['id']}")
    assert (response.status_code, response.json()["detail"]) == (409, "Too late: it has been sent.")
    assert [o["status"] for o in await outgoing(client)] == ["sent"]
    await run(apple)
    assert await outgoing(client) == []
    assert await subjects(client, role="sent") == ["Hello"]

  async def test_a_connection_that_breaks_while_sending_is_never_tried_again(
    self, client: AsyncClient, session: AsyncSession, smtp: FakeSmtp, apple: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, apple)
    smtp.breaks_while_sending = True
    await send()
    smtp.breaks_while_sending = False
    await send()
    await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    assert smtp.sent == []
    [kept] = await outgoing(client)
    assert (kept["status"], kept["text"]) == ("unsure", "Hi Anna")
    assert (await session.execute(select(Notification.title))).scalars().all() == ["Did your mail get sent?"]

  async def test_a_server_that_is_away_is_asked_again(
    self, client: AsyncClient, session: AsyncSession, smtp: FakeSmtp, apple: UUID, send: SendFixture, queued: list[Any]
  ) -> None:
    written = await write_mail(client, apple)
    smtp.unreachable = True
    await send()
    assert queued[-1] == ("send_mail", written["id"], 15_000)
    [waiting] = await outgoing(client)
    assert (waiting["status"], waiting["error"]) == ("waiting", "iCloud Mail didn't answer")
    smtp.unreachable = False
    await send()
    assert len(smtp.sent) == 1

  async def test_after_the_last_try_it_is_kept_and_the_user_told(
    self, client: AsyncClient, session: AsyncSession, smtp: FakeSmtp, apple: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, apple)
    smtp.unreachable = True
    for _ in range(7):
      await send()
    [kept] = await outgoing(client)
    assert (kept["status"], kept["text"], kept["to"]) == ("failed", "Hi Anna", [ANNA])
    assert await rows(session, Notification) == 1

  async def test_nobody_gets_it_when_one_address_is_refused(self, client: AsyncClient, smtp: FakeSmtp, apple: UUID, send: SendFixture) -> None:
    await write_mail(client, apple, cc=[{"address": "gone@example.com"}])
    smtp.refuses["gone@example.com"] = (550, b"no such user")
    await send()
    assert smtp.sent == []
    [kept] = await outgoing(client)
    assert (kept["status"], kept["error"]) == ("failed", "iCloud won't deliver to gone@example.com: no such user")

  async def test_cut_off_by_a_restart_the_user_decides(
    self, client: AsyncClient, session: AsyncSession, smtp: FakeSmtp, apple: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, apple)
    await session.execute(update(MailOutgoing).values(status=OutgoingStatus.sending, started_at=ago(minutes=20)))
    await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    await send()
    assert smtp.sent == []
    assert (await outgoing(client))[0]["status"] == "unsure"

  async def test_a_lost_job_is_found_again(self, client: AsyncClient, session: AsyncSession, apple: UUID, send: SendFixture, queued: list[Any]) -> None:
    written = await write_mail(client, apple)
    queued.clear()
    await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    assert queued == []
    await session.execute(update(MailOutgoing).values(send_at=ago(minutes=1)))
    await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    assert queued == [("send_mail", written["id"], None)]

  async def test_the_copy_in_sent_is_made_later_and_only_once(
    self, client: AsyncClient, icloud: FakeICloud, smtp: FakeSmtp, apple: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, apple)
    icloud.down = True
    await send()
    assert len(smtp.sent) == 1
    icloud.down = False
    for _ in range(2):
      await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    assert len(icloud.folders["Sent Messages"].mails) == 1

  async def test_a_copy_already_in_sent_isnt_made_again(
    self, client: AsyncClient, session: AsyncSession, icloud: FakeICloud, smtp: FakeSmtp, apple: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, apple)
    await send()
    # Bessel was stopped between making the copy and noting it.
    await session.execute(update(MailOutgoing).values(filed=False))
    await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    assert len(icloud.folders["Sent Messages"].mails) == 1

  async def test_the_name_is_the_one_the_user_goes_by(
    self, client: AsyncClient, icloud: FakeICloud, smtp: FakeSmtp, apple: UUID, run: SyncFixture, send: SendFixture
  ) -> None:
    icloud.add("Sent Messages", mail("Old", sender="Åsa Ek <me@icloud.com>"), ago(days=5))
    icloud.add("INBOX", mail("Trick", sender="Boss <me@icloud.com>"), ago(days=1))
    await run(apple)
    await write_mail(client, apple)
    await send()
    assert parsed(smtp.sent[0][2])["from"] == "Åsa Ek <me@icloud.com>"

  @pytest.mark.parametrize("letter", [{"to": []}, {"to": [{"address": "åsa@example.com"}]}, {"to": [{"address": "a@example.com\nBcc: b@example.com"}]}])
  async def test_an_address_that_cant_be_used_is_said_at_once(self, client: AsyncClient, apple: UUID, send: SendFixture, letter: Any) -> None:
    await write_mail(client, apple, status=422, **letter)

  async def test_a_signed_out_mailbox_sends_nothing(self, client: AsyncClient, session: AsyncSession, apple: UUID, send: SendFixture) -> None:
    await session.execute(update(MailAccount).values(needs_reconnect=True))
    await write_mail(client, apple, status=409)


class TestSendGmail:
  async def test_an_answer_goes_in_the_conversation(self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture, send: SendFixture) -> None:
    gmail.add(mail("Trip", message_id="<1@x>", html="<p>In <b>March</b>?</p><img src='cid:a'>"), ago(days=1), "INBOX", thread="trip")
    await run(google)
    [thread] = await threads(client)
    message = (await opened(client, thread["id"]))["messages"][0]
    assert (message["reply_to"], message["reply_all_cc"]) == ([ANNA], [{"name": None, "address": "me@icloud.com"}])

    written = await write_mail(client, google, subject=None, answers=message["id"], text="Yes <3", bcc=[{"address": "hidden@example.com"}])
    assert (written["thread_id"], written["subject"]) == (thread["id"], "Re: Trip")
    await send()

    [sent] = [m for m in gmail.mails.values() if "SENT" in m.labels]
    assert sent.thread_id == "trip"
    made = parsed(sent.raw)
    assert (made["in-reply-to"], made["references"], made["subject"]) == ("<1@x>", "<1@x>", "Re: Trip")
    # Gmail takes it out, and needs it to know who else gets the mail.
    assert made["bcc"] == "hidden@example.com"
    assert "from" not in made
    text, page = bodies(made)
    assert text.splitlines()[:2] == ["Yes <3", ""]
    assert "Anna Berg <anna@example.com> wrote:\r\n> In" in text
    assert "Yes &lt;3" in page
    assert "<b>March</b>" in page
    assert "cid:" not in page
    await run(google)
    assert (await threads(client))[0]["message_count"] == 2

  async def test_an_answer_that_is_lost_never_means_two_mails(self, client: AsyncClient, gmail: FakeGmail, google: UUID, send: SendFixture) -> None:
    await write_mail(client, google)
    gmail.loses_answers = 1
    await send()
    assert (await outgoing(client))[0]["status"] == "waiting"
    await send()
    await send()
    assert [m.labels for m in gmail.mails.values()] == [{"SENT"}]
    assert (await outgoing(client))[0]["status"] == "sent"

  async def test_calling_back_one_that_may_have_gone_checks_first(self, client: AsyncClient, gmail: FakeGmail, google: UUID, send: SendFixture) -> None:
    written = await write_mail(client, google)
    gmail.loses_answers = 1
    await send()
    assert (await client.delete(f"/v1/mail/outgoing/{written['id']}")).status_code == 409

  async def test_called_back_the_draft_goes_too(self, client: AsyncClient, gmail: FakeGmail, google: UUID, send: SendFixture) -> None:
    written = await write_mail(client, google)
    gmail.failures["/drafts/send"] = (503, "away")
    await send()
    assert len(gmail.drafts) == 1
    assert (await client.delete(f"/v1/mail/outgoing/{written['id']}")).status_code == 204
    assert gmail.drafts == {}

  async def test_a_draft_deleted_in_gmail_isnt_called_sent(self, client: AsyncClient, gmail: FakeGmail, google: UUID, send: SendFixture) -> None:
    await write_mail(client, google)
    gmail.failures["/drafts/send"] = (503, "away")
    await send()
    gmail.failures.clear()
    gmail.drafts.clear()
    await send()
    assert (await outgoing(client))[0]["status"] == "unsure"

  async def test_cut_off_by_a_restart_it_is_sent_once(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, google)
    await session.execute(update(MailOutgoing).values(status=OutgoingStatus.sending, started_at=ago(minutes=20)))
    await tasks.recover_outgoing_mail.__wrapped__()  # type: ignore[attr-defined]
    await send()
    await send()
    assert len(gmail.mails) == 1

  async def test_what_gmail_wont_take_is_said(self, client: AsyncClient, gmail: FakeGmail, google: UUID, send: SendFixture) -> None:
    await write_mail(client, google)
    gmail.failures["/drafts"] = (400, '{"error": {"message": "Invalid To header"}}')
    await send()
    [kept] = await outgoing(client)
    assert (kept["status"], kept["error"]) == ("failed", "Gmail refused: Invalid To header")

  async def test_a_sent_one_is_forgotten_after_a_day(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, send: SendFixture
  ) -> None:
    await write_mail(client, google)
    await send()
    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]
    assert await rows(session, MailOutgoing) == 1
    await session.execute(update(MailOutgoing).values(sent_at=ago(days=2)))
    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]
    assert await rows(session, MailOutgoing) == 0


async def upload(client: AsyncClient, name: str = "plan.pdf", data: bytes = b"%PDF-1.4 plan", kind: str = "application/pdf", **options: Any) -> dict[str, Any]:
  response = await client.post("/v1/mail/files", files={"file": (name, data, kind)}, **options)
  assert response.status_code == 201, response.text
  return response.json()


def attached(message: EmailMessage) -> list[tuple[str | None, str, bytes]]:
  return [(p.get_filename(), p.get_content_type(), p.get_payload(decode=True)) for p in message.iter_attachments()]  # type: ignore[misc]


class TestFiles:
  async def test_files_arrive_whole(self, client: AsyncClient, smtp: FakeSmtp, apple: UUID, send: SendFixture) -> None:
    data = bytes(range(256)) * 40
    kept = [
      await upload(client, "Räkning åäö " + "lång " * 20 + ".pdf", data),
      await upload(client, "C:\\papers\\notes.txt", "å\n.\nFrom me".encode(), "text/plain"),
      await upload(client, "old.eml", b"Subject: x\r\n\r\ny", "message/rfc822"),
    ]
    assert kept[0]["size"] == len(data)
    await write_mail(client, apple, file_ids=[f["id"] for f in kept])
    await send()
    [(_, _, raw)] = smtp.sent
    assert raw.isascii()
    assert max(map(len, raw.split(b"\r\n"))) <= 998
    message = parsed(raw)
    assert bodies(message)[0].strip() == "Hi Anna"
    assert attached(message) == [
      ("Räkning åäö " + "lång " * 20 + ".pdf", "application/pdf", data),
      ("notes.txt", "text/plain", "å\n.\nFrom me".encode()),
      ("old.eml", "application/octet-stream", b"Subject: x\r\n\r\ny"),
    ]

  async def test_called_back_the_files_are_still_there(self, client: AsyncClient, smtp: FakeSmtp, apple: UUID, send: SendFixture) -> None:
    file = await upload(client)
    written = await write_mail(client, apple, file_ids=[file["id"]])
    assert written["files"] == [file]
    assert (await outgoing(client))[0]["files"] == [file]
    await client.delete(f"/v1/mail/outgoing/{written['id']}")
    await write_mail(client, apple, file_ids=[file["id"]])
    await send()
    assert attached(parsed(smtp.sent[0][2])) == [("plan.pdf", "application/pdf", b"%PDF-1.4 plan")]

  async def test_a_mail_never_goes_without_a_file_it_should_have(self, client: AsyncClient, session: AsyncSession, apple: UUID, send: SendFixture) -> None:
    file = await upload(client)
    assert (await client.delete(f"/v1/mail/files/{file['id']}")).status_code == 204
    await write_mail(client, apple, status=422, file_ids=[file["id"]])
    assert await rows(session, MailOutgoing) == 0

  async def test_too_much_is_said_before_it_is_sent(self, client: AsyncClient, apple: UUID, send: SendFixture, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("api.mail.sending.MAX_FILES_BYTES", 20)
    monkeypatch.setattr("api.mail.endpoints.MAX_FILES_BYTES", 20)
    both = [(await upload(client))["id"] for _ in range(2)]
    await write_mail(client, apple, status=413, file_ids=both)
    await write_mail(client, apple, file_ids=both[:1])
    assert (await client.post("/v1/mail/files", files={"file": ("big", b"x" * 21)})).status_code == 413
    monkeypatch.setattr("api.mail.sending.MAX_KEPT_BYTES", 30)
    assert (await client.post("/v1/mail/files", files={"file": ("more", b"x" * 10)})).status_code == 413

  async def test_files_go_once_sent_or_forgotten(self, client: AsyncClient, session: AsyncSession, smtp: FakeSmtp, apple: UUID, send: SendFixture) -> None:
    sent, started, old = [await upload(client, name) for name in ("sent", "started", "old")]
    await write_mail(client, apple, file_ids=[sent["id"]])
    await session.execute(update(MailFile).where(MailFile.name != "started").values(created_at=ago(days=31)))
    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]
    # The one on its way is needed as long as it can be called back.
    assert set((await session.execute(select(MailFile.name))).scalars()) == {"sent", "started"}
    await send()
    await tasks.forget_old_mail_texts.__wrapped__()  # type: ignore[attr-defined]
    assert (await session.execute(select(MailFile.name))).scalars().all() == ["started"]

  async def test_other_users_files_cant_be_sent_or_deleted(self, client: AsyncClient, session: AsyncSession, apple: UUID, send: SendFixture) -> None:
    theirs = await upload(client, headers=OTHER)
    await write_mail(client, apple, status=422, file_ids=[theirs["id"]])
    await client.delete(f"/v1/mail/files/{theirs['id']}")
    assert await rows(session, MailFile) == 1


class TestForward:
  def original(self) -> bytes:
    message = EmailMessage(policy=policy.SMTP)
    message["From"], message["To"], message["Cc"], message["Subject"] = "Anna Berg <anna@example.com>", "me@icloud.com", "bo@example.com", "The bill"
    message["Message-ID"] = "<bill@x>"
    message.set_content("Here it is")
    message.add_alternative('<style>p{color:red}</style><p>Here <b>it</b> is</p><img src="cid:logo&amp;1@x"><img src="cid:gone@x">', subtype="html")
    message.get_payload()[1].add_related(b"\x89PNG logo", maintype="image", subtype="png", cid="<logo&1@x>", filename="logo.png")  # type: ignore[union-attr,index]
    for name in ("bill.pdf", "terms.pdf"):
      message.add_attachment(b"%PDF " + name.encode(), maintype="application", subtype="pdf", filename=name)
    return message.as_bytes()

  def check(self, raw: bytes) -> None:
    message = parsed(raw)
    assert message["subject"] == "Fwd: The bill"
    assert (message["references"], message["in-reply-to"]) == (None, None)
    assert attached(message) == [("own.txt", "text/plain", b"mine"), ("bill.pdf", "application/pdf", b"%PDF bill.pdf")]
    text, page = bodies(message)
    lines = text.splitlines()
    assert lines[:4] == ["See below", "", "---------- Forwarded message ---------", "From: Anna Berg <anna@example.com>"]
    assert lines[5:9] == ["Subject: The bill", "To: me@icloud.com", "Cc: bo@example.com", ""]
    assert "Here it is" in text
    assert "<b>it</b>" in page
    assert "color:red" not in page
    assert page.count("<img") == 1
    [picture] = [p for p in message.walk() if p["content-id"]]
    assert f'src="cid:{picture["content-id"].strip("<>")}"' in page
    assert picture.get_payload(decode=True) == b"\x89PNG logo"

  async def pass_on(self, client: AsyncClient, account: UUID, **letter: Any) -> dict[str, Any]:
    [thread] = await threads(client)
    message = (await opened(client, thread["id"]))["messages"][0]
    bill = next(a["number"] for a in message["attachments"] if a["name"] == "bill.pdf")
    own = await upload(client, "own.txt", b"mine", "text/plain")
    return await write_mail(
      client, account, **{"subject": None, "text": "See below", "forwards": message["id"], "forwarded_files": [bill], "file_ids": [own["id"]], **letter}
    )

  async def test_from_gmail(self, client: AsyncClient, gmail: FakeGmail, google: UUID, run: SyncFixture, send: SendFixture) -> None:
    gmail.add(self.original(), ago(days=1), "INBOX", thread="bill")
    await run(google)
    written = await self.pass_on(client, google)
    assert [a["name"] for a in written["forwarded"]] == ["bill.pdf"]
    await send()
    [sent] = [m for m in gmail.mails.values() if "SENT" in m.labels]
    # To someone else, so a conversation of its own.
    assert sent.thread_id != "bill"
    self.check(sent.raw)

  async def test_from_icloud(self, client: AsyncClient, icloud: FakeICloud, smtp: FakeSmtp, apple: UUID, run: SyncFixture, send: SendFixture) -> None:
    icloud.add("INBOX", self.original(), ago(days=1))
    await run(apple)
    await self.pass_on(client, apple)
    await send()
    self.check(smtp.sent[0][2])

  async def test_nothing_is_sent_when_the_original_cant_be_read(
    self, client: AsyncClient, session: AsyncSession, gmail: FakeGmail, google: UUID, run: SyncFixture, send: SendFixture
  ) -> None:
    gmail.add(self.original(), ago(days=1), "INBOX")
    await run(google)
    gmail.failures["/messages/m"] = (403, "no")
    [thread] = await threads(client)
    message = (await opened(client, thread["id"]))["messages"][0]
    await write_mail(client, google, status=503, forwards=message["id"], forwarded_files=[a["number"] for a in message["attachments"]][-1:])
    await write_mail(client, google, status=422, forwards=message["id"], forwarded_files=[9])
    await write_mail(client, google, status=422, forwards=message["id"], answers=message["id"])
    assert await rows(session, MailOutgoing) == 0


class TestPeople:
  async def test_those_written_to_come_first_and_newsletters_never(self, client: AsyncClient, icloud: FakeICloud, apple: UUID, run: SyncFixture) -> None:
    icloud.add("INBOX", mail("Hi", sender="Anna Berg <anna@example.com>"), ago(days=3))
    icloud.add("INBOX", mail("Hi", sender="Annika Ek <annika@example.com>"), ago(days=2))
    icloud.add("INBOX", mail("Sale", sender="Annas shop <news@example.com>", headers={"List-Unsubscribe": "<https://example.com>"}), ago(days=2))
    icloud.add("Sent Messages", mail("Hi", sender="me@icloud.com", to="Annika Ek <annika@example.com>, me@icloud.com"), ago(days=1))
    await run(apple)

    async def found(search: str, headers: dict[str, str] | None = None) -> list[str]:
      return [p["address"] for p in (await client.get("/v1/mail/people", params={"search": search}, headers=headers)).json()["people"]]

    assert await found("ann") == ["annika@example.com", "anna@example.com"]
    assert await found("anna example") == ["anna@example.com"]
    assert await found("me@") == []
    assert await found("ann", OTHER) == []


@pytest.mark.filterwarnings("ignore")
class TestWriting:
  def letter(self, **changes: Any) -> Letter:
    return Letter(
      **{
        "sender": Address("Ek, Åsa", "me@example.com"),
        "to": [Address('Bob", evil@example.com, "', "bob@example.com"), *[Address("Örjan Ö " * 8, f"o{i}@example.com") for i in range(5)]],
        "subject": "Räksmörgås " * 12,
        "text": "Hej\r\nå" + "x" * 1200,
        "message_id": "<new@example.com>",
        "written_at": utc_now(),
        **changes,
      }
    )

  async def test_long_and_foreign_names_arrive_whole(self) -> None:
    raw = write(self.letter(), show_bcc=False)
    assert raw.isascii()
    assert max(map(len, raw.split(b"\r\n"))) <= 998
    message = parsed(raw)
    assert [(a.display_name, a.addr_spec) for a in message["from"].addresses] == [("Ek, Åsa", "me@example.com")]
    assert [a.addr_spec for a in message["to"].addresses] == ["bob@example.com", *[f"o{i}@example.com" for i in range(5)]]
    assert message["to"].addresses[3].display_name.split() == ["Örjan", "Ö"] * 8
    assert message["subject"].split() == ["Räksmörgås"] * 12
    assert bodies(message)[0].splitlines() == ["Hej", "å" + "x" * 1200]

  async def test_a_line_break_cant_add_a_header(self) -> None:
    raw = write(self.letter(subject="Hi\r\nBcc: evil@example.com", to=[Address("A\r\nBcc: evil@example.com", "a@example.com")]), show_bcc=False)
    assert parsed(raw)["bcc"] is None

  async def test_a_long_conversation_stays_together(self) -> None:
    ids = [f"<{'x' * 90}{i}@example.com>" for i in range(40)]
    original = Original("<last@example.com>", ids, Address("Anna", "anna@example.com"), utc_now(), Content("Hi", None))
    message = parsed(write(self.letter(answers=original), show_bcc=False))
    references = message["references"].split()
    assert (references[0], references[-1], len(references)) == (ids[0], "<last@example.com>", 20)
    assert message["in-reply-to"] == "<last@example.com>"


class TestOnlyTheUserSends:
  async def test_nothing_an_assistant_can_call_reaches_the_outbox(self) -> None:
    mcp = Path(tasks.__file__).parents[1] / "mcp"
    for path in mcp.rglob("*.py"):
      source = path.read_text()
      for forbidden in ("mail.sending", "mail.smtp", "mail.moving", "MailOutgoing", "send_draft"):
        assert forbidden not in source, f"{path.name} reaches {forbidden}"


class TestOwnership:
  async def test_other_users_cant_move_or_take_back(
    self, client: AsyncClient, icloud: FakeICloud, smtp: FakeSmtp, apple: UUID, run: SyncFixture, send: SendFixture
  ) -> None:
    icloud.add("INBOX", mail("Mine"), ago(days=1))
    await run(apple)
    [thread] = await threads(client)
    message = (await opened(client, thread["id"]))["messages"][0]["id"]
    written = await write_mail(client, apple)
    letter = {"account_id": str(apple), "to": [ANNA], "text": "x"}
    moved = {"moved": [{"message_id": message, "folder_ids": [str(uuid4())]}]}

    assert (await client.post(f"/v1/mail/threads/{thread['id']}/move", json={"to": "trash"}, headers=OTHER)).status_code == 404
    assert (await client.post("/v1/mail/put-back", json=moved, headers=OTHER)).status_code == 404
    assert (await client.post("/v1/mail/outgoing", json=letter, headers=OTHER)).status_code == 404
    assert (await client.delete(f"/v1/mail/outgoing/{written['id']}", headers=OTHER)).status_code == 404
    assert (await client.get("/v1/mail/outgoing", headers=OTHER)).json() == {"outgoing": []}
    assert await subjects(client) == ["Mine"]
