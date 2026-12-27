from datetime import date
from typing import Any
from uuid import uuid4

import pytest
import pytest_asyncio
from api.mcp.tools import subscriptions as tools
from api.models.bank_account import BankAccount
from api.models.subscription import Subscription
from api.models.transaction import Transaction, TransactionDirection
from api.models.user import User
from api.postgres import AsyncSession
from api.subscriptions import endpoints
from api.subscriptions.terms import events_after, next_charge
from api.tests.fixtures.database import SaveFixture
from api.tests.fixtures.mcp import ConnectFixture, mcp_call, mcp_call_error
from httpx import AsyncClient

TODAY = date(2026, 10, 1)
FIBER = {
  "name": "Fiberbolaget",
  "currency": "sek",
  "cadence": "monthly",
  "prices": [{"from_date": "2027-08-01", "amount": 45_900, "approximate": True}, {"from_date": "2026-08-01", "amount": 38_100}],
  "charged_on": "2026-08-27",
  "notice_count": 1,
  "notice_unit": "months",
  "match": ["fiberbolaget"],
}


@pytest.fixture(autouse=True)
def frozen_today(monkeypatch: pytest.MonkeyPatch) -> None:
  monkeypatch.setattr(endpoints, "_today", lambda user: TODAY)
  monkeypatch.setattr(tools, "today_in", lambda zone: TODAY)


@pytest_asyncio.fixture(autouse=True)
async def in_stockholm(session: AsyncSession, user: User, other_user: User) -> None:
  user.timezone = other_user.timezone = "Europe/Stockholm"
  await session.flush()


@pytest_asyncio.fixture
async def checking(save_fixture: SaveFixture, user: User) -> BankAccount:
  account = BankAccount(name="Lönekonto", currency="SEK", base_balance=0, subtype="checking", user_id=user.id)
  await save_fixture(account)
  return account


async def pay(save_fixture: SaveFixture, account: BankAccount, day: date, amount: int, text: str = "AUTOGIRO FIBERBOLAGET 123", **fields: Any) -> None:
  await save_fixture(
    Transaction(
      amount=amount,
      transaction_date=day,
      dedup_hash=uuid4().hex,
      description=text,
      bank_account_id=account.id,
      user_id=account.user_id,
      **{"currency": "SEK", "direction": TransactionDirection.debit, **fields},
    )
  )


async def add(client: AsyncClient, **more: Any) -> dict[str, Any]:
  response = await client.post("/v1/subscriptions", json={**FIBER, **more})
  assert response.status_code == 201, response.text
  return response.json()


async def change(client: AsyncClient, item: dict[str, Any], **body: Any) -> dict[str, Any]:
  response = await client.patch(f"/v1/subscriptions/{item['id']}", json=body)
  assert response.status_code == 200, response.text
  return response.json()


async def overview(client: AsyncClient) -> dict[str, Any]:
  return (await client.get("/v1/subscriptions")).json()


def terms(**fields: Any) -> Subscription:
  prices = fields.pop("prices", [("2026-01-01", 10_000)])
  steps = [{"from_date": day, "amount": amount, "approximate": False} for day, amount in prices]
  return Subscription(**{"cadence": "monthly", "currency": "SEK", "prices": steps, "match": [], **fields})


def ahead(subscription: Subscription, today: date = TODAY) -> list[tuple[str, date, date | None]]:
  return [(e.kind.value, e.date, e.act_by) for e in events_after(subscription, next_charge(subscription, None, today), today)]


class TestTerms:
  def test_the_last_day_to_leave_is_the_notice_before_the_price_goes_up(self) -> None:
    prices = [("2026-08-01", 38_100), ("2027-08-01", 45_900)]
    rises = date(2027, 8, 1)
    assert ahead(terms(prices=prices, notice_count=1, notice_unit="months")) == [("price_change", rises, date(2027, 6, 30))]
    assert ahead(terms(prices=prices, notice_count=14, notice_unit="days")) == [("price_change", rises, date(2027, 7, 17))]
    assert ahead(terms(prices=prices)) == [("price_change", rises, date(2027, 7, 31))]
    # Bound past the rise, or already cancelled: nothing to act on. Nor when it gets cheaper.
    assert ahead(terms(prices=prices, binding_until=date(2027, 12, 31)))[0] == ("price_change", rises, None)
    assert ahead(terms(prices=prices, ends_on=date(2027, 7, 1))) == [("ends", date(2027, 7, 1), None)]
    assert ahead(terms(prices=[("2026-08-01", 45_900), ("2027-08-01", 38_100)])) == [("price_change", rises, None)]

  def test_a_trial_a_binding_and_a_yearly_renewal_come_with_their_last_day(self) -> None:
    trial = terms(prices=[("2026-09-26", 0), ("2026-10-03", 143_900)])
    assert ahead(trial) == [("trial_ends", date(2026, 10, 3), date(2026, 10, 2))]
    bound = terms(binding_until=date(2027, 1, 31), notice_count=1, notice_unit="months")
    assert ahead(bound) == [("binding_ends", date(2027, 1, 31), date(2026, 12, 31))]
    yearly = terms(cadence="yearly", charged_on=date(2025, 12, 2), notice_count=5, notice_unit="days")
    assert ahead(yearly) == [("renews", date(2026, 12, 2), date(2026, 11, 26))]

  def test_what_to_act_on_first_comes_first(self) -> None:
    both = terms(cadence="yearly", charged_on=date(2025, 11, 20), binding_until=date(2026, 12, 1), notice_count=2, notice_unit="months")
    # Bound past the renewal, so only the binding can be acted on, and its day has come before the renewal's.
    assert ahead(both) == [("binding_ends", date(2026, 12, 1), date(2026, 10, 1)), ("renews", date(2026, 11, 20), None)]

  def test_the_next_payment_is_counted_from_a_day_it_is_due_or_the_last_one_seen(self) -> None:
    assert next_charge(terms(charged_on=date(2026, 1, 31)), date(2026, 9, 30), TODAY) == date(2026, 10, 31)
    assert next_charge(terms(charged_on=TODAY), None, TODAY) == TODAY
    assert next_charge(terms(), TODAY, TODAY) == date(2026, 11, 1)
    assert next_charge(terms(charged_on=date(2026, 9, 5), ends_on=date(2026, 10, 4)), None, TODAY) is None
    assert next_charge(terms(), None, TODAY) is None


class TestSubscriptions:
  @pytest.mark.asyncio
  async def test_shows_what_it_costs_now_and_later(self, client: AsyncClient, save_fixture: SaveFixture, checking: BankAccount) -> None:
    await pay(save_fixture, checking, date(2026, 8, 27), 38_100)
    await pay(save_fixture, checking, date(2026, 9, 27), 38_100, "BG 123", name="Fiberbolaget")
    await pay(save_fixture, checking, date(2026, 9, 28), 38_100, direction=TransactionDirection.credit)
    await pay(save_fixture, checking, date(2026, 9, 29), 20_000, "ICA NARA")
    await add(client)
    await add(client, name="Molnet", cadence="yearly", is_business=True, prices=[{"from_date": "2026-01-01", "amount": 120_000}], charged_on=None, match=[])
    await add(client, name="Avslutat", ends_on="2026-09-30")

    body = await overview(client)

    fiber, cloud, ended = body["subscriptions"]
    assert (fiber["name"], fiber["state"], fiber["currency"], fiber["amount"], fiber["per_year"]) == ("Fiberbolaget", "active", "SEK", 38_100, 457_200)
    assert (fiber["next_charge"], fiber["next_amount"], fiber["issues"]) == ("2026-10-27", 38_100, [])
    assert [(p["date"], p["amount"]) for p in fiber["payments"]] == [("2026-09-27", 38_100), ("2026-08-27", 38_100)]
    assert (fiber["paid_total"], fiber["paid_count"], fiber["paid_since"]) == (76_200, 2, "2026-08-27")
    assert [(e["old_amount"], e["amount"], e["approximate"], e["act_by"]) for e in fiber["events"]] == [(38_100, 45_900, True, "2027-06-30")]
    assert (cloud["per_month"], cloud["payments"], ended["state"]) == (10_000, [], "ended")
    assert body["totals"] == [
      {"is_business": False, "currency": "SEK", "count": 1, "per_month": 38_100, "per_year": 457_200},
      {"is_business": True, "currency": "SEK", "count": 1, "per_month": 10_000, "per_year": 120_000},
    ]

  @pytest.mark.parametrize(
    ("day", "paid", "more", "issue"),
    [
      (date(2026, 9, 27), 42_000, {}, ("price_differs", 38_100)),
      (date(2026, 9, 27), 42_000, {"varies": True}, None),
      (date(2026, 9, 27), 60_000, {"varies": True}, ("price_differs", 38_100)),
      # What follows use moves a few kronor, and one with a set price doesn't.
      (date(2026, 9, 27), 2_400, {"varies": True, "prices": [{"from_date": "2026-01-01", "amount": 500}]}, None),
      (date(2026, 9, 27), 2_400, {"prices": [{"from_date": "2026-01-01", "amount": 500}]}, ("price_differs", 500)),
      # Two invoices at once, and an invoice in another currency.
      (date(2026, 9, 27), 76_200, {}, None),
      (date(2026, 9, 27), 3_900, {"currency": "USD"}, None),
      # The invoice for the time before the price changed.
      (date(2026, 9, 27), 30_000, {"prices": [{"from_date": "2026-01-01", "amount": 30_000}, {"from_date": "2026-09-01", "amount": 38_100}]}, None),
      (
        date(2026, 9, 27),
        30_000,
        {"prices": [{"from_date": "2026-01-01", "amount": 30_000}, {"from_date": "2026-08-01", "amount": 38_100}]},
        ("price_differs", 38_100),
      ),
      (date(2026, 9, 27), 38_100, {"ends_on": "2026-09-15"}, ("charged_after_end", None)),
      (date(2026, 9, 27), 38_100, {"ends_on": "2026-09-20"}, None),
      (date(2026, 9, 27), 9_900, {"prices": [{"from_date": "2026-09-20", "amount": 0}, {"from_date": "2026-12-20", "amount": 9_900}]}, ("price_differs", 0)),
    ],
  )
  @pytest.mark.asyncio
  async def test_a_payment_that_is_not_as_agreed_is_shown(
    self,
    client: AsyncClient,
    save_fixture: SaveFixture,
    checking: BankAccount,
    day: date,
    paid: int,
    more: dict[str, Any],
    issue: tuple[str, int | None] | None,
  ) -> None:
    await pay(save_fixture, checking, day, paid)
    item = await add(client, **more)

    assert [(i["kind"], i["expected"]) for i in item["issues"]] == ([issue] if issue else [])
    assert (await change(client, item, payments_checked_on=str(day)))["issues"] == []

  @pytest.mark.asyncio
  async def test_payments_from_before_it_started_are_not_its_own(self, client: AsyncClient, save_fixture: SaveFixture, checking: BankAccount) -> None:
    await pay(save_fixture, checking, date(2026, 7, 31), 57_800)
    await pay(save_fixture, checking, date(2026, 8, 1), 38_100)
    item = await add(client, started_on="2026-08-01")
    assert (item["paid_count"], item["paid_total"], item["paid_since"]) == (1, 38_100, "2026-08-01")

  @pytest.mark.asyncio
  async def test_payments_to_the_same_shop_go_to_the_one_with_that_price(self, client: AsyncClient, save_fixture: SaveFixture, checking: BankAccount) -> None:
    shop = {"match": ["APP STORE"], "notice_count": None, "notice_unit": None}
    for day, amount in [(date(2026, 7, 8), 1_200), (date(2026, 8, 3), 4_900), (date(2026, 9, 8), 1_500), (date(2026, 9, 28), 59_900)]:
      await pay(save_fixture, checking, day, amount, "APP STORE")
    await add(client, **shop, name="Storage", prices=[{"from_date": "2026-01-08", "amount": 1_200}])
    course = await add(client, **shop, name="Course", cadence="yearly", prices=[{"from_date": "2026-09-28", "amount": 59_900}])
    assert [payment["amount"] for payment in course["payments"]] == [59_900]

    await add(client, **shop, name="Music", prices=[{"from_date": "2026-01-08", "amount": 2_000}])
    storage, music, course = sorted((await overview(client))["subscriptions"], key=lambda item: item["amount"])
    # The 49 kr was for something else. The 15 kr is what the storage costs now: nearer its price than the music's.
    assert music["payments"] == []
    assert [payment["amount"] for payment in storage["payments"]] == [1_500, 1_200]
    assert [issue["paid"] for issue in storage["issues"]] == [1_500]
    assert [payment["amount"] for payment in course["payments"]] == [59_900]
    assert course["issues"] == []

  @pytest.mark.asyncio
  async def test_a_change_can_be_undone(self, client: AsyncClient) -> None:
    item = await add(client, unsure="Does it end by itself?")
    changed = await change(client, item, unsure=None, charged_on="2026-08-05", prices=[{"from_date": "2026-08-01", "amount": 40_000}], name=None)
    assert (changed["name"], changed["unsure"], changed["amount"], changed["next_charge"]) == ("Fiberbolaget", None, 40_000, "2026-10-05")
    assert (changed["changes"][0]["by"], changed["changes"][0]["fields"]) == ("user", ["charged_on", "prices", "unsure"])
    # The same again is no change.
    assert len((await change(client, item, charged_on="2026-08-05"))["changes"]) == 2

    back = (await client.post(f"/v1/subscriptions/{item['id']}/undo")).json()

    assert back == item
    assert (await client.post(f"/v1/subscriptions/{item['id']}/undo")).status_code == 409

  @pytest.mark.asyncio
  async def test_refuses_terms_that_make_no_sense(self, client: AsyncClient) -> None:
    same_day = [{"from_date": "2026-08-01", "amount": 1}, {"from_date": "2026-08-01", "amount": 2}]
    for wrong in ({"prices": same_day}, {"prices": []}, {"notice_unit": None}, {"currency": "kronor"}, {"cancel_url": "javascript:alert(1)"}):
      assert (await client.post("/v1/subscriptions", json={**FIBER, **wrong})).status_code == 422, wrong
    item = await add(client)
    assert (await client.patch(f"/v1/subscriptions/{item['id']}", json={"notice_count": 3})).status_code == 422

  @pytest.mark.asyncio
  async def test_a_removed_one_stays_away_unless_the_user_takes_it_back(self, connect: ConnectFixture, client: AsyncClient) -> None:
    item = await add(client)
    assert (await client.delete(f"/v1/subscriptions/{item['id']}")).status_code == 204
    assert (await overview(client))["subscriptions"] == []
    assert (await client.patch(f"/v1/subscriptions/{item['id']}", json={"name": "X"})).status_code == 404
    assert (await mcp_call(connect, "get_subscriptions"))["removed"] == ["Fiberbolaget"]
    assert "removed" in await mcp_call_error(connect, "save_subscription", {"subscription": SAID | {"name": "fiberbolaget"}, "why": "A mail"})

    assert (await client.post(f"/v1/subscriptions/{item['id']}/restore")).json()["id"] == item["id"]
    assert len((await overview(client))["subscriptions"]) == 1
    assert (await client.post(f"/v1/subscriptions/{item['id']}/restore")).status_code == 404

  @pytest.mark.asyncio
  async def test_another_user_sees_and_changes_nothing(self, client: AsyncClient, other_client: AsyncClient) -> None:
    item = await add(client)
    assert (await overview(other_client)) == {"subscriptions": [], "totals": []}
    path = f"/v1/subscriptions/{item['id']}"
    answers = [
      await other_client.patch(path, json={"name": "Mine"}),
      await other_client.post(f"{path}/undo"),
      await other_client.delete(path),
      await other_client.post(f"{path}/restore"),
    ]
    assert [answer.status_code for answer in answers] == [404] * 4
    assert (await overview(client))["subscriptions"][0]["name"] == "Fiberbolaget"

  @pytest.mark.asyncio
  async def test_its_payments_are_marked_among_what_repeats(self, client: AsyncClient, save_fixture: SaveFixture, checking: BankAccount) -> None:
    for month in (7, 8, 9):
      await pay(save_fixture, checking, date(2026, month, 27), 38_100)
      await pay(save_fixture, checking, date(2026, month, 5), 20_000, "AUTOGIRO ELBOLAGET")
    item = await add(client)

    series = (await client.get("/v1/recurring")).json()["series"]

    assert {s["name"]: s["subscription_id"] for s in series} == {"AUTOGIRO FIBERBOLAGET": item["id"], "AUTOGIRO ELBOLAGET": None}


SAID = {"name": "Musiken", "currency": "SEK", "cadence": "monthly", "prices": [{"from_date": "2026-05-01", "amount": 129.5}], "match": ["musiken"]}


class TestForAssistants:
  @pytest.mark.asyncio
  async def test_writes_down_terms_and_says_why(self, connect: ConnectFixture, client: AsyncClient, save_fixture: SaveFixture, checking: BankAccount) -> None:
    await pay(save_fixture, checking, date(2026, 9, 10), 13_900, "MUSIKEN AB")
    saved = await mcp_call(connect, "save_subscription", {"subscription": SAID | {"unsure": "Betalar du för den?"}, "why": "Mail, 1 May"})
    assert (saved["amount"], saved["per_year"], saved["last_paid"], saved["paid_total"]) == (129.5, 1554, "2026-09-10", 139)
    assert saved["problems"] == [{"kind": "price_differs", "date": "2026-09-10", "paid": 139, "expected": 129.5}]

    prices = [*SAID["prices"], {"from_date": "2026-09-01", "amount": 139}, {"from_date": "2027-01-01", "amount": 149}]
    later = await mcp_call(connect, "save_subscription", {"subscription_id": saved["id"], "subscription": {"prices": prices}, "why": "New price"})
    assert (later["amount"], later["problems"], later["unsure"]) == (139, [], "Betalar du för den?")
    assert [(c["kind"], c["old_amount"], c["amount"], c["act_by"]) for c in later["changes_ahead"]] == [("price_change", 139, 149, "2026-12-31")]

    [shown] = (await overview(client))["subscriptions"]
    assert [(c["by"], c["fields"], c["why"]) for c in shown["changes"]] == [("assistant", ["prices"], "New price"), ("assistant", [], "Mail, 1 May")]
    await change(client, shown, unsure=None)
    [known] = (await mcp_call(connect, "get_subscriptions"))["subscriptions"]
    assert (known["set_by_user"], known["unsure"]) == (["unsure"], None)

  @pytest.mark.asyncio
  async def test_a_new_one_needs_its_price_and_a_name_of_its_own(self, connect: ConnectFixture) -> None:
    assert "cadence, prices" in await mcp_call_error(connect, "save_subscription", {"subscription": {"name": "Musiken", "currency": "SEK"}, "why": "x"})
    saved = await mcp_call(connect, "save_subscription", {"subscription": SAID, "why": "Mail"})
    assert saved["id"] in await mcp_call_error(connect, "save_subscription", {"subscription": SAID, "why": "Mail"})
    assert "number and a unit" in await mcp_call_error(
      connect, "save_subscription", {"subscription": SAID | {"name": "Annat", "notice_count": 1}, "why": "Mail"}
    )

  @pytest.mark.asyncio
  async def test_ended_ones_only_when_asked_for(self, connect: ConnectFixture) -> None:
    await mcp_call(connect, "save_subscription", {"subscription": SAID | {"ends_on": "2026-09-01"}, "why": "Mail"})
    found = await mcp_call(connect, "get_subscriptions")
    assert (found["subscriptions"], found["totals"]) == ([], [])
    assert len((await mcp_call(connect, "get_subscriptions", {"include_ended": True}))["subscriptions"]) == 1
    assert (await mcp_call(connect, "get_subscriptions", token="token-b"))["removed"] == []
