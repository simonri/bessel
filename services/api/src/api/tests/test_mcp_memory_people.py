from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from api.mcp import dates as memory_tools
from api.memory import service
from api.memory.people import memory_people_service
from api.models.calendar_account import CalendarAccount
from api.models.calendar_event import CalendarEvent
from api.models.contact import Contact, ContactSource
from api.models.memory_fact import MemoryFact, MemoryKind, MemoryStatus
from api.models.user import User
from api.postgres import AsyncSession
from api.tests.fixtures.mcp import ConnectFixture, mcp_call
from api.tests.test_mcp_memory import FakeEmbedder, fact, guess, known, remember, revise


async def person(connect: ConnectFixture, name: str, token: str = "token-a") -> dict[str, Any]:
  return await mcp_call(connect, "get_person", {"name": name}, token=token)


async def events(connect: ConnectFixture, *items: dict[str, Any], token: str = "token-a") -> list[dict[str, Any]]:
  return (await mcp_call(connect, "save_events", {"events": list(items)}, token=token))["results"]


async def timeline(connect: ConnectFixture, token: str = "token-a", **arguments: Any) -> list[str]:
  return [event["title"] for event in (await mcp_call(connect, "get_timeline", arguments, token=token))["events"]]


async def review(connect: ConnectFixture) -> dict[str, Any]:
  return await mcp_call(connect, "review_memory")


async def add_contact(session: AsyncSession, user: User, name: str, **extra: Any) -> Contact:
  account = CalendarAccount(user_id=user.id, provider="google", email=f"{user.id}-{name}@example.com", can_read_people=True, encrypted_credentials="x")
  session.add(account)
  await session.flush()
  source = ContactSource(user_id=user.id, account_id=account.id)
  session.add(source)
  await session.flush()
  contact = Contact(user_id=user.id, source_id=source.id, resource_name=f"people/{name}", person={}, display_name=name, methods=[], **extra)
  session.add(contact)
  await session.flush()
  return contact


class TestPerson:
  @pytest.mark.asyncio
  async def test_a_name_brings_up_everything_about_them(self, connect: ConnectFixture, session: AsyncSession, user: User) -> None:
    await add_contact(session, user, "Anna 🌸", birthday_month=5, birthday_day=3, notes="Vegetarian")
    await remember(
      connect,
      fact("hur ni träffades", "På en dykkurs", area="människor/vänner", people=["Anna"], sensitivity="relationships"),
      fact("dykning", "Dyker gärna med Anna", area="fritid"),
      fact("skostorlek", "44"),
    )
    await events(connect, {"title": "Middag", "happened_on": "2026-05-03", "people": ["anna"]}, {"title": "Handlade", "happened_on": "2026-05-04"})

    found = await person(connect, "ANNA")

    assert found["known"] is True
    assert found["person"]["name"] == "Anna"
    assert [(f["attribute"], f["mentioned"]) for f in found["facts"]] == [("hur ni träffades", False), ("dykning", True)]
    assert found["facts"][0]["sensitivity"] == "relationships"
    assert [e["title"] for e in found["timeline"]] == ["Middag"]
    assert (found["contact"]["name"], found["contact"]["birthday"], found["contact"]["notes"]) == ("Anna 🌸", "--05-03", "Vegetarian")

  @pytest.mark.asyncio
  async def test_their_page_holds_only_what_is_about_them(self, connect: ConnectFixture, session: AsyncSession, user: User) -> None:
    await remember(connect, fact("jobb", "Är läkare", people=["Anna"]), fact("dykning", "Dyker gärna med Anna", area="fritid"))
    await events(
      connect,
      {"title": "Middag", "happened_on": "2026-05-03", "people": ["Anna"]},
      {"title": "Handlade present till Anna", "happened_on": "2026-05-04"},
      {"title": "Föddes", "happened_on": "1992-05-03", "about": "Anna"},
      {"title": "Lång dag", "happened_on": "2026-05-03", "kind": "day", "detail": "Åt med Anna", "people": ["Anna"]},
      {"title": "Vårveckan", "happened_on": "2026-04-27", "ended_on": "2026-05-03", "kind": "chapter", "detail": "Med Anna", "people": ["Anna"]},
    )
    asked = await person(connect, "Anna")

    page = await memory_people_service.dossier_of(session, user, UUID(asked["person"]["id"]), tz=ZoneInfo("Europe/Stockholm"))

    assert ([f.attribute for f in page.facts], [e.title for e in page.timeline], [e.title for e in page.life]) == (["jobb"], ["Middag"], ["Föddes"])
    assert [(f["attribute"], f["mentioned"]) for f in asked["facts"]] == [("jobb", False), ("dykning", True)]
    assert [e["title"] for e in asked["timeline"]] == ["Handlade present till Anna", "Middag"]
    assert await timeline(connect, person="Anna") == ["Middag", "Föddes"]
    assert set(await timeline(connect, query="anna", start="2026-05-03", end="2026-05-03")) == {"Lång dag", "Middag", "Vårveckan"}

  @pytest.mark.asyncio
  async def test_other_names_find_the_same_person(self, connect: ConnectFixture) -> None:
    await mcp_call(connect, "save_person", {"name": "Anna Berg", "aliases": ["Annie"], "relation": "kusin"})
    await remember(connect, fact("jobb", "Är läkare", area="människor", people=["Annie"]))

    for name in ("Annie", "Anna", "anna berg"):
      found = await person(connect, name)
      assert (found["person"]["name"], found["person"]["relation"], len(found["facts"])) == ("Anna Berg", "kusin", 1), name

  @pytest.mark.asyncio
  async def test_someone_unknown_is_said_to_be_unknown(self, connect: ConnectFixture) -> None:
    await remember(connect, fact("jobb", "Är läkare", area="människor", people=["Annika"]))

    found = await person(connect, "Anna")

    assert found["known"] is False
    assert (found["person"], found["facts"], found["contact"]) == (None, [], None)

  @pytest.mark.asyncio
  async def test_a_name_two_people_share_is_never_guessed(self, connect: ConnectFixture) -> None:
    await remember(connect, fact("a", "Läkare", people=["Anna Berg"]), fact("b", "Lärare", people=["Anna Lind"]))

    found = await person(connect, "Anna")
    assert (found["known"], found["person"], [p["name"] for p in found["others"]]) == (True, None, ["Anna Berg", "Anna Lind"])

    async with connect() as client:
      result = await client.call_tool("remember", {"facts": [fact("ny", "Ny"), fact("c", "Fyller 30", people=["Anna"])]})
    assert result.is_error
    assert [f["attribute"] for f in (await mcp_call(connect, "search_memory", {}))["facts"]] == ["b", "a"]

  @pytest.mark.asyncio
  async def test_someone_only_in_the_address_book_is_known(self, connect: ConnectFixture, session: AsyncSession, user: User) -> None:
    await add_contact(session, user, "Anna Berg", organization="Sjukhuset")

    found = await person(connect, "anna")

    assert (found["known"], found["person"], found["contact"]["organization"]) == (True, None, "Sjukhuset")

  @pytest.mark.asyncio
  async def test_calendar_events_with_them_count_as_moments(self, connect: ConnectFixture, session: AsyncSession, user: User, make_event: Any) -> None:
    now = datetime.now(UTC)
    await make_event(title="Lunch med Anna", start_at=now - timedelta(days=3))
    await make_event(title="Bio", start_at=now + timedelta(days=3), attendees=[{"name": "Anna Berg", "email": "anna@example.com"}])
    await make_event(title="Annandag", start_at=now)

    assert [(m["title"], m["source"]) for m in (await person(connect, "Anna"))["moments"]] == [("Bio", "calendar"), ("Lunch med Anna", "calendar")]

  @pytest.mark.asyncio
  async def test_two_entries_become_one(self, connect: ConnectFixture) -> None:
    await remember(connect, fact("a", "Läkare", people=["Annie"]), fact("b", "Lärare", people=["Anna Berg"]), fact("c", "Båda", people=["Annie", "Anna Berg"]))
    into = (await person(connect, "Anna Berg"))["person"]["id"]

    merged = await mcp_call(connect, "save_person", {"name": "Annie", "same_as": into})

    assert (merged["id"], merged["aliases"]) == (into, ["Annie"])
    assert {f["attribute"] for f in (await person(connect, "Annie"))["facts"] if not f["mentioned"]} == {"a", "b", "c"}
    assert [p["name"] for p in (await mcp_call(connect, "get_profile"))["people"]] == ["Anna Berg"]

  @pytest.mark.asyncio
  async def test_a_changed_or_merged_fact_is_still_about_them(self, connect: ConnectFixture) -> None:
    [job, title] = await remember(connect, fact("jobb", "Läkare", people=["Anna"]), fact("titel", "Överläkare", people=["Bo"]))
    [changed] = await revise(connect, {"fact_id": job["fact"]["id"], "action": "supersede", "statement": "Kirurg"})
    assert changed["fact"]["people"] == ["Anna"]

    [merged] = await revise(connect, {"fact_id": title["fact"]["id"], "action": "merge", "into_id": changed["fact"]["id"]})
    assert merged["fact"]["people"] == ["Anna", "Bo"]

  @pytest.mark.asyncio
  async def test_the_profile_lists_people_unless_all_about_them_is_held_back(self, connect: ConnectFixture) -> None:
    await remember(connect, fact("a", "Läkare", people=["Anna"]), fact("b", "Hemligt", people=["Bo"], sensitivity="private"))

    assert [p["name"] for p in (await mcp_call(connect, "get_profile"))["people"]] == ["Anna"]
    assert [p["name"] for p in (await mcp_call(connect, "get_profile", {"sensitive": ["private"]}))["people"]] == ["Anna", "Bo"]

  @pytest.mark.asyncio
  async def test_nobody_else_sees_or_changes_them(self, connect: ConnectFixture) -> None:
    await remember(connect, fact("jobb", "Läkare", people=["Anna"]))
    mine = (await person(connect, "Anna"))["person"]["id"]

    assert (await person(connect, "Anna", token="token-b"))["known"] is False
    theirs = await mcp_call(connect, "save_person", {"name": "Anna", "relation": "chef"}, token="token-b")
    assert theirs["id"] != mine
    assert (await person(connect, "Anna"))["person"]["relation"] is None
    async with connect(token="token-b") as client:
      assert (await client.call_tool("save_person", {"name": "Anna", "same_as": mine})).is_error


class TestTimeline:
  @pytest.mark.asyncio
  async def test_what_happened_comes_newest_first_within_the_days_asked_for(self, connect: ConnectFixture) -> None:
    await events(
      connect,
      {"title": "Resa", "happened_on": "2026-11-16", "ended_on": "2026-12-19", "people": ["Anna"]},
      {"title": "Flyttade", "happened_on": "2026-03-01"},
      {"title": "Dag", "happened_on": "2026-12-01", "kind": "day", "detail": "Lugn dag vid havet"},
    )

    assert await timeline(connect) == ["Dag", "Resa", "Flyttade"]
    assert await timeline(connect, start="2026-12-10", end="2026-12-31") == ["Resa"]
    assert await timeline(connect, end="2026-06-01") == ["Flyttade"]
    assert await timeline(connect, person="anna") == ["Resa"]
    assert await timeline(connect, person="Bo") == []
    assert await timeline(connect, query="havet lugn") == ["Dag"]
    assert await timeline(connect, diary=False) == ["Resa", "Flyttade"]
    assert await timeline(connect, token="token-b") == []

  @pytest.mark.asyncio
  async def test_telling_it_again_corrects_it(self, connect: ConnectFixture) -> None:
    [first] = await events(connect, {"title": "Flyttade hem", "happened_on": "2026-03-01"})
    [again] = await events(connect, {"title": "flyttade  hem", "happened_on": "2026-03-01", "detail": "Till huset"})
    [moved] = await events(connect, {"title": "Flyttade", "happened_on": "2026-03-02", "event_id": first["event"]["id"]})

    assert [r["outcome"] for r in (first, again, moved)] == ["added", "updated", "updated"]
    assert {r["event"]["id"] for r in (first, again, moved)} == {first["event"]["id"]}
    assert await timeline(connect) == ["Flyttade"]

  @pytest.mark.asyncio
  async def test_a_day_has_one_diary_entry(self, connect: ConnectFixture) -> None:
    await events(connect, {"title": "Kväll", "happened_on": "2026-12-01", "kind": "day"}, {"title": "Möte", "happened_on": "2026-12-01"})
    [morning] = await events(connect, {"title": "Slutligt", "happened_on": "2026-12-01", "kind": "day"})

    assert morning["outcome"] == "updated"
    assert sorted(await timeline(connect)) == ["Möte", "Slutligt"]

  @pytest.mark.asyncio
  async def test_two_users_have_a_diary_each(self, connect: ConnectFixture) -> None:
    for token, title in (("token-a", "Min dag"), ("token-b", "Deras dag")):
      await events(connect, {"title": title, "happened_on": "2026-12-01", "kind": "day"}, token=token)
    assert await timeline(connect) == ["Min dag"]
    assert await timeline(connect, token="token-b") == ["Deras dag"]

  @pytest.mark.asyncio
  async def test_another_users_event_cannot_be_changed_and_nothing_is_half_saved(self, connect: ConnectFixture) -> None:
    [theirs] = await events(connect, {"title": "Deras", "happened_on": "2026-03-01"}, token="token-b")

    async with connect() as client:
      result = await client.call_tool(
        "save_events",
        {"events": [{"title": "Min", "happened_on": "2026-03-01"}, {"title": "X", "happened_on": "2026-03-01", "event_id": theirs["event"]["id"]}]},
      )

    assert result.is_error
    assert await timeline(connect) == []
    assert await timeline(connect, token="token-b") == ["Deras"]

  @pytest.mark.asyncio
  async def test_the_profile_keeps_up_with_what_happened_lately(self, connect: ConnectFixture, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(memory_tools, "today_in", lambda tz: date(2026, 12, 22))
    await events(
      connect,
      {"title": "Kom hem", "happened_on": "2026-12-19"},
      {"title": "Vardagligt", "happened_on": "2026-12-20", "importance": 2},
      {"title": "Länge sedan", "happened_on": "2026-11-01", "importance": 5},
      {"title": "Läkartid", "happened_on": "2027-01-10", "sensitivity": "health"},
      {"title": "Konsert", "happened_on": "2027-01-05"},
      {"title": "Dag 20", "happened_on": "2026-12-20", "kind": "day", "importance": 2},
      {"title": "Dag 21", "happened_on": "2026-12-21", "kind": "day", "importance": 2},
    )

    assert [e["title"] for e in (await mcp_call(connect, "get_profile"))["timeline"]] == ["Konsert", "Dag 21", "Kom hem"]
    assert "Läkartid" in [e["title"] for e in (await mcp_call(connect, "get_profile", {"sensitive": ["health"]}))["timeline"]]

  @pytest.mark.asyncio
  async def test_searching_memory_finds_events_too(self, connect: ConnectFixture) -> None:
    await events(connect, {"title": "Dykkurs på Koh Tao", "happened_on": "2026-03-01"})

    found = await mcp_call(connect, "search_memory", {"query": "dykkurs"})

    assert ([e["title"] for e in found["events"]], found["total"]) == (["Dykkurs på Koh Tao"], None)


class TestLivesOfOthers:
  @pytest.mark.asyncio
  async def test_someones_life_is_theirs_and_not_part_of_the_users(self, connect: ConnectFixture) -> None:
    await events(
      connect,
      {"title": "Flyttade till Oslo", "happened_on": "2022-06-15", "about": "Anna", "category": "move", "precision": "year"},
      {"title": "Föddes i Umeå", "happened_on": "1992-05-03", "about": "Anna", "category": "birth"},
      {"title": "Middag med Anna", "happened_on": "2026-05-03", "people": ["Anna"]},
    )

    found = await person(connect, "Anna")

    assert [(e["title"], e["happened_on"], e["precision"], e["category"]) for e in found["life"]] == [
      ("Föddes i Umeå", "1992-05-03", "day", "birth"),
      ("Flyttade till Oslo", "2022-01-01", "year", "move"),
    ]
    assert [e["title"] for e in found["timeline"]] == ["Middag med Anna"]
    assert await timeline(connect) == ["Middag med Anna"]
    assert await timeline(connect, person="Anna") == ["Middag med Anna", "Flyttade till Oslo", "Föddes i Umeå"]
    assert [e["about"] for e in (await mcp_call(connect, "search_memory", {"query": "oslo"}))["events"]] == ["Anna"]

  @pytest.mark.asyncio
  async def test_two_people_can_have_the_same_kind_of_day(self, connect: ConnectFixture) -> None:
    born = {"title": "Föddes", "happened_on": "1992-05-03", "category": "birth"}
    first, second, own, again = await events(connect, {**born, "about": "Anna"}, {**born, "about": "Bo"}, born, {**born, "about": "Anna", "detail": "I Umeå"})

    assert [r["outcome"] for r in (first, second, own, again)] == ["added", "added", "added", "updated"]
    assert again["event"]["id"] == first["event"]["id"]

  @pytest.mark.asyncio
  async def test_a_rough_date_told_again_is_the_same_event(self, connect: ConnectFixture) -> None:
    moved = {"title": "Flyttade", "about": "Anna", "precision": "month", "approximate": True}
    [first] = await events(connect, {**moved, "happened_on": "2022-06-10", "ended_on": "2024-02-03"})
    [again] = await events(connect, {**moved, "happened_on": "2022-06-25"})

    assert (first["event"]["happened_on"], first["event"]["ended_on"], first["event"]["approximate"]) == ("2022-06-01", "2024-02-29", True)
    assert again["outcome"] == "updated"

  @pytest.mark.asyncio
  async def test_a_diary_entry_is_never_someone_elses(self, connect: ConnectFixture) -> None:
    async with connect() as client:
      result = await client.call_tool("save_events", {"events": [{"title": "Dag", "happened_on": "2026-05-03", "kind": "day", "about": "Anna"}]})
    assert result.is_error

  @pytest.mark.asyncio
  async def test_the_card_keeps_what_isnt_sent(self, connect: ConnectFixture) -> None:
    instagram = {"platform": "Instagram", "handle": "anna.b", "note": "bilder"}
    await mcp_call(connect, "save_person", {"name": "Anna", "birthday": "--05-03", "lives_in": "Oslo", "socials": [instagram]})
    await mcp_call(connect, "save_person", {"name": "Anna", "relation": "kusin"})

    card = (await person(connect, "Anna"))["person"]

    assert (card["birthday"], card["lives_in"], card["relation"]) == ("--05-03", "Oslo", "kusin")
    assert card["socials"] == [{**instagram, "url": None}]
    async with connect() as client:
      assert (await client.call_tool("save_person", {"name": "Anna", "birthday": "3 maj"})).is_error
      assert (await client.call_tool("save_person", {"name": "Anna", "socials": [{"platform": "X", "url": "javascript:alert(1)"}]})).is_error

  @pytest.mark.asyncio
  async def test_merging_brings_their_life_along(self, connect: ConnectFixture) -> None:
    await events(connect, {"title": "Föddes", "happened_on": "1992-05-03", "about": "Annie"})
    await mcp_call(connect, "save_person", {"name": "Annie", "birthday": "1992-05-03", "socials": [{"platform": "X", "handle": "annie"}]})
    into = await mcp_call(connect, "save_person", {"name": "Bertil", "lives_in": "Oslo"})

    merged = await mcp_call(connect, "save_person", {"name": "Annie", "same_as": into["id"]})

    assert (merged["birthday"], merged["lives_in"], [s["handle"] for s in merged["socials"]]) == ("1992-05-03", "Oslo", ["annie"])
    assert [e["about"] for e in (await person(connect, "Bertil"))["life"]] == ["Bertil"]


class TestSearchPages:
  @pytest.mark.asyncio
  async def test_every_fact_can_be_reached_page_by_page(self, connect: ConnectFixture) -> None:
    await remember(connect, *(fact(f"fakta {n}", f"Nummer {n}") for n in range(5)))

    pages = [await mcp_call(connect, "search_memory", {"limit": 2, "offset": offset}) for offset in (0, 2, 4)]

    assert [page["total"] for page in pages] == [5, 5, 5]
    assert len({f["id"] for page in pages for f in page["facts"]}) == 5


class TestReview:
  @pytest.mark.asyncio
  async def test_lists_what_needs_care(self, connect: ConnectFixture, session: AsyncSession, user: User, monkeypatch: pytest.MonkeyPatch) -> None:
    embedder = FakeEmbedder(home=("huset", "villan"), shoes=("skor",))
    monkeypatch.setattr(service, "get_embedder", lambda: embedder)
    old = datetime.now(UTC) - timedelta(days=90)
    for attribute, importance, status in (
      ("gammalt viktigt", 4, MemoryStatus.confirmed),
      ("gammalt", 3, MemoryStatus.confirmed),
      ("gissning", 3, MemoryStatus.hypothesis),
    ):
      session.add(
        MemoryFact(
          user_id=user.id,
          area="x",
          attribute=attribute,
          statement=attribute,
          kind=MemoryKind.inferred,
          status=status,
          importance=importance,
          confirmed_at=old,
          created_at=old,
        )
      )
    await session.flush()
    [_, _, day, named, *_] = await remember(
      connect,
      fact("boende", "Äger huset", area="hem"),
      fact("hemma", "Bor i villan", area="hem"),
      fact("dag 15 dec", "0 av 3 planpunkter", area="arbete"),
      fact("lunch", "Anna äter gärna ute", area="mat"),
      fact("jobb", "Läkare", area="människor", people=["Anna"]),
      fact("helg", "Fiskar ofta med Anna", area="fritid"),
    )
    await revise(connect, {"fact_id": named["fact"]["id"], "action": "doubt", "evidence": [{"source": "calendar"}]})

    found = await review(connect)

    assert [{p["first"]["attribute"], p["second"]["attribute"]} for p in found["duplicates"]] == [{"boende", "hemma"}]
    assert [f["attribute"] for f in found["stale"]] == ["gammalt viktigt"]
    assert [f["attribute"] for f in found["old_guesses"]] == ["gissning"]
    assert [f["id"] for f in found["events_as_facts"]] == [day["fact"]["id"]]
    assert [f["attribute"] for f in found["contested"]] == ["lunch"]
    assert [f["attribute"] for f in found["people_unlinked"]] == ["lunch"]
    assert found["total_facts"] == 9

  @pytest.mark.asyncio
  async def test_a_fact_just_rewritten_is_no_longer_stale(self, connect: ConnectFixture, session: AsyncSession, user: User) -> None:
    old = datetime.now(UTC) - timedelta(days=90)
    facts = [
      MemoryFact(
        user_id=user.id, area="x", attribute=name, statement=name, kind=MemoryKind.stated, status=MemoryStatus.confirmed, importance=4, confirmed_at=old
      )
      for name in ("omskriven", "sammanslagen", "flyttad", "dubblett")
    ]
    session.add_all(facts)
    await session.flush()
    rewritten, merged, moved, duplicate = (str(f.id) for f in facts)

    await revise(
      connect,
      {"fact_id": rewritten, "action": "update", "statement": "Gäller i dag"},
      {"fact_id": duplicate, "action": "merge", "into_id": merged, "statement": "Gäller också i dag"},
      {"fact_id": moved, "action": "update", "area": "y"},
    )

    assert [f["attribute"] for f in (await review(connect))["stale"]] == ["flyttad"]

  @pytest.mark.asyncio
  async def test_people_who_may_be_the_same_are_listed(self, connect: ConnectFixture) -> None:
    await mcp_call(connect, "save_person", {"name": "Annie", "aliases": ["Anna"]})
    # The full name is someone new until told otherwise.
    await remember(connect, fact("jobb", "Läkare", people=["Anna Berg"]), fact("hund", "Har hund", people=["Cecilia"]))

    assert [[p["name"] for p in pair] for pair in (await review(connect))["same_name"]] == [["Anna Berg", "Annie"]]

  @pytest.mark.asyncio
  async def test_only_the_users_own_memory_is_reviewed(self, connect: ConnectFixture) -> None:
    await remember(connect, guess("dag 1 dec", "x", [await known(connect)]))
    theirs = await mcp_call(connect, "review_memory", token="token-b")
    assert (theirs["total_facts"], theirs["events_as_facts"]) == (0, [])


@pytest.fixture
def make_event(session: AsyncSession, user: User) -> Any:
  from api.models.calendar import Calendar

  calendar: Calendar | None = None

  async def _make(*, title: str, start_at: datetime, **extra: Any) -> CalendarEvent:
    nonlocal calendar
    if calendar is None:
      account = CalendarAccount(user_id=user.id, provider="google", email="me@example.com", encrypted_credentials="x")
      session.add(account)
      await session.flush()
      calendar = Calendar(account_id=account.id, external_id="c", name="Privat", color="#000000")
      session.add(calendar)
      await session.flush()
    event = CalendarEvent(
      calendar_id=calendar.id,
      external_id=title,
      title=title,
      all_day=False,
      start_at=start_at,
      end_at=start_at + timedelta(hours=1),
      **{"attendees": [], **extra},
    )
    session.add(event)
    await session.flush()
    return event

  return _make
