"""The people in the user's life, and everything known about one of them.

A person is found by any name the user has for them, in memory, in the address book or in the calendar, so that
naming someone is enough to know them.
"""

import re
from collections.abc import Sequence
from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from api.calendars.repository import CalendarEventRepository
from api.common.utils import utc_now
from api.contacts.repository import ContactInteractionRepository, ContactRepository
from api.exceptions import ValidationError
from api.memory.changes import MemoryChangeRepository
from api.memory.names import mention_of, name_words, part_of_name, same_name
from api.memory.repository import MemoryEventRepository, MemoryFactRepository, MemoryPersonRepository
from api.memory.schemas import EventBrief, PersonBrief, PersonCard, PersonDetail, PersonDossier, PersonFact, PersonMoment, PersonUpdate
from api.models.calendar_event import CalendarEvent
from api.models.contact import Contact, ContactMethodKind
from api.models.memory_event import MemoryEvent, MemoryEventKind
from api.models.memory_fact import MemoryFact, MemorySensitivity
from api.models.memory_person import MemoryPerson
from api.models.user import User
from api.postgres import AsyncSession

MENTIONS_MAX = 40
TIMELINE_MAX = 50
MOMENTS_MAX = 40
CALENDAR_BACK = timedelta(days=365)
CALENDAR_AHEAD = timedelta(days=90)


def brief(person: MemoryPerson) -> PersonBrief:
  return PersonBrief(id=person.id, name=person.name, aliases=person.aliases, relation=person.relation, contact_id=person.contact_id)


def detail(person: MemoryPerson) -> PersonDetail:
  return PersonDetail(**brief(person).model_dump(), birthday=person.birthday, lives_in=person.lives_in, socials=person.socials)


def event_brief(event: MemoryEvent) -> EventBrief:
  return EventBrief(
    id=event.id,
    kind=event.kind,
    about=event.about.name if event.about else None,
    category=event.category,
    precision=event.precision,
    approximate=event.approximate,
    happened_on=event.happened_on,
    ended_on=event.ended_on,
    title=event.title,
    detail=event.detail,
    importance=event.importance,
    sensitivity=event.sensitivity,
    people=[person.name for person in event.people],
    review_on=event.review_on,
    outcome=event.outcome,
  )


def _names(person: MemoryPerson) -> list[str]:
  return [person.name, *person.aliases]


def matching(name: str, people: Sequence[MemoryPerson]) -> list[MemoryPerson]:
  """Whoever goes by exactly this name, else everyone it could be short for."""
  exact = [person for person in people if same_name(name, _names(person))]
  return exact or [person for person in people if any(part_of_name(name, known) for known in _names(person))]


def _contacts_named(names: Sequence[str], contacts: Sequence[Contact]) -> list[Contact]:
  exact = [c for c in contacts if any(same_name(name, filter(None, (c.display_name, c.nickname))) for name in names)]
  return exact or [c for c in contacts if any(part_of_name(name, c.display_name) for name in names)]


def _birthday(contact: Contact) -> str | None:
  if not contact.birthday_month or not contact.birthday_day:
    return None
  year = f"{contact.birthday_year:04d}" if contact.birthday_year else "-"
  return f"{year}-{contact.birthday_month:02d}-{contact.birthday_day:02d}"


def _card(contact: Contact) -> PersonCard:
  def values(kind: ContactMethodKind) -> list[str]:
    return [method.value for method in contact.methods if method.kind == kind]

  return PersonCard(
    id=contact.id,
    name=contact.display_name,
    nickname=contact.nickname,
    organization=contact.organization,
    job_title=contact.job_title,
    phones=values(ContactMethodKind.phone),
    emails=values(ContactMethodKind.email),
    addresses=values(ContactMethodKind.address),
    birthday=_birthday(contact),
    notes=contact.notes,
    tags=contact.tags,
  )


def person_fact(fact: MemoryFact, *, mentioned: bool) -> PersonFact:
  return PersonFact(
    id=fact.id,
    area=fact.area,
    attribute=fact.attribute,
    statement=fact.statement,
    kind=fact.kind,
    status=fact.status,
    importance=fact.importance,
    sensitivity=fact.sensitivity,
    confirmed_on=fact.confirmed_at.date() if fact.confirmed_at else None,
    mentioned=mentioned,
  )


def _was_there(event: CalendarEvent, mention: re.Pattern[str] | None, emails: set[str]) -> bool:
  guests = [guest for guest in event.attendees if not guest.get("is_self")]
  if emails & {(guest.get("email") or "").lower() for guest in guests}:
    return True
  return mention is not None and any(mention.search(text) for text in (event.title, *(guest.get("name") or "" for guest in guests)))


class MemoryPeopleService:
  async def check(self, session: AsyncSession, user: User, names: Sequence[str]) -> None:
    """Refuses a name several people share, before anything is saved, rather than guess who is meant."""
    known = await MemoryPersonRepository.from_session(session).list_all(user.id) if names else []
    for name in names:
      if len(matches := matching(name, known)) > 1:
        raise ValidationError(f"'{name}' could be {', '.join(person.name for person in matches)}; use the full name")

  async def named(self, session: AsyncSession, user: User, names: Sequence[str]) -> list[MemoryPerson]:
    """The people going by `names`, adding whoever is new."""
    await self.check(session, user, names)
    repository = MemoryPersonRepository.from_session(session)
    known = list(await repository.list_all(user.id)) if names else []
    found: dict[UUID, MemoryPerson] = {}
    for name in names:
      matches = matching(name, known)
      if matches:
        person = matches[0]
      else:
        person = MemoryPerson(user_id=user.id, name=" ".join(name.split()), aliases=[], socials=[], contact_id=await self._contact_id(session, user, name))
        await repository.create(person, flush=True)
        known.append(person)
      found[person.id] = person
    return list(found.values())

  async def _contact_id(self, session: AsyncSession, user: User, name: str) -> UUID | None:
    contacts = await ContactRepository.from_session(session).list_for_user(user.id)
    exact = [contact for contact in contacts if same_name(name, [contact.display_name])]
    return exact[0].id if len(exact) == 1 else None

  async def list_people(self, session: AsyncSession, user: User) -> list[PersonBrief]:
    return [brief(person) for person in await MemoryPersonRepository.from_session(session).list_all(user.id)]

  async def _owned(self, session: AsyncSession, user: User, person_id: UUID) -> MemoryPerson:
    return await MemoryPersonRepository.from_session(session).get_owned_or_404(person_id, user.id, not_found_message="Person not found")

  async def save(self, session: AsyncSession, user: User, name: str, update: PersonUpdate) -> PersonDetail:
    [person] = await self.named(session, user, [name])
    return await self._change(session, user, person, update)

  async def update(self, session: AsyncSession, user: User, person_id: UUID, update: PersonUpdate) -> PersonDetail:
    return await self._change(session, user, await self._owned(session, user, person_id), update)

  async def _change(self, session: AsyncSession, user: User, person: MemoryPerson, update: PersonUpdate) -> PersonDetail:
    sent = update.model_fields_set
    others = [other for other in await MemoryPersonRepository.from_session(session).list_all(user.id) if other.id != person.id]
    if update.name is not None:
      taken = next((other for other in others if same_name(update.name, [other.name])), None)
      if taken is not None:
        raise ValidationError(f"There is already someone called {taken.name}; merge them instead")
      person.name = " ".join(update.name.split())
    if update.aliases is not None:
      person.aliases = list({name_words(alias): alias.strip() for alias in update.aliases if not same_name(alias, [person.name])}.values())
    if "relation" in sent:
      person.relation = (update.relation or "").strip() or None
    if "birthday" in sent:
      person.birthday = update.birthday
    if "lives_in" in sent:
      person.lives_in = (update.lives_in or "").strip() or None
    if update.socials is not None:
      person.socials = [social.model_dump(exclude_none=True) for social in update.socials]
    if "contact_id" in sent:
      if update.contact_id is not None:
        await ContactRepository.from_session(session).get_owned_or_404(update.contact_id, user.id, not_found_message="Contact not found.")
      person.contact_id = update.contact_id
    await session.flush()
    return detail(person)

  async def merge(self, session: AsyncSession, user: User, person_id: UUID, into_id: UUID) -> PersonDetail:
    """Two entries for one person become one; the other's name lives on as something they are also called."""
    if person_id == into_id:
      raise ValidationError("Pick another person to merge into")
    person, into = await self._owned(session, user, person_id), await self._owned(session, user, into_id)
    into.aliases = list({name_words(name): name for name in (*into.aliases, *_names(person)) if not same_name(name, [into.name])}.values())
    into.relation = into.relation or person.relation
    into.contact_id = into.contact_id or person.contact_id
    into.birthday = into.birthday or person.birthday
    into.lives_in = into.lives_in or person.lives_in
    into.socials = [*into.socials, *(social for social in person.socials if social not in into.socials)]
    repository = MemoryPersonRepository.from_session(session)
    await repository.move_links(person, into)
    person.set_deleted_at()
    await session.flush()
    return detail(into)

  async def forget(self, session: AsyncSession, user: User, person_id: UUID) -> None:
    """Removes the person and what is stored of their own life, not the facts and events that name them: those are the
    user's own to forget."""
    person = await self._owned(session, user, person_id)
    life = await MemoryEventRepository.from_session(session).forget_life_of(person)
    await MemoryChangeRepository.from_session(session).erase(user.id, [person.id, *life])
    await MemoryPersonRepository.from_session(session).drop_links(person)
    person.set_deleted_at()
    await session.flush()

  async def dossier_of(self, session: AsyncSession, user: User, person_id: UUID, *, tz: ZoneInfo) -> PersonDossier:
    """Their page: only what is about them, not what merely names them."""
    person = await self._owned(session, user, person_id)
    return await self._dossier(session, user, person.name, person, tz=tz, mentions=False)

  async def dossier(self, session: AsyncSession, user: User, name: str, *, tz: ZoneInfo) -> PersonDossier:
    """For an assistant: also what names them without being about them, marked as mentioned."""
    people = await MemoryPersonRepository.from_session(session).list_all(user.id)
    matches = matching(name, people)
    if len(matches) > 1:
      # Mixing up two people is worse than asking which one.
      return self._empty(others=matches)
    return await self._dossier(session, user, name, matches[0] if matches else None, tz=tz)

  def _empty(self, others: Sequence[MemoryPerson]) -> PersonDossier:
    return PersonDossier(
      known=bool(others),
      person=None,
      others=[brief(p) for p in others],
      facts=[],
      life=[],
      timeline=[],
      contact=None,
      other_contacts=[],
      moments=[],
    )

  async def _dossier(self, session: AsyncSession, user: User, name: str, person: MemoryPerson | None, *, tz: ZoneInfo, mentions: bool = True) -> PersonDossier:
    names = [name, *(_names(person) if person else [])]
    contacts = await ContactRepository.from_session(session).list_for_user(user.id)
    contact = next((c for c in contacts if person and c.id == person.contact_id), None)
    other_contacts: list[Contact] = []
    if contact is None:
      named = _contacts_named(names, contacts)
      contact, other_contacts = (named[0], []) if len(named) == 1 else (None, named)
    if contact is not None:
      names.append(contact.display_name)

    mention = mention_of(names)
    facts, seen_facts = [], 0
    for fact in await MemoryFactRepository.from_session(session).list_current(user.id):
      if person is not None and any(p.id == person.id for p in fact.people):
        facts.append(person_fact(fact, mentioned=False))
      elif mentions and mention is not None and seen_facts < MENTIONS_MAX and (mention.search(fact.attribute) or mention.search(fact.statement)):
        seen_facts += 1
        facts.append(person_fact(fact, mentioned=True))
    facts.sort(key=lambda fact: (fact.mentioned, -fact.importance))

    everything = await MemoryEventRepository.from_session(session).list_between(user.id)
    life = [event for event in everything if person is not None and event.about_id == person.id]
    events = [
      event
      for event in everything
      if event.kind == MemoryEventKind.event
      and event.about_id is None
      and (
        (person is not None and any(p.id == person.id for p in event.people))
        or (mentions and mention is not None and (mention.search(event.title) or mention.search(event.detail or "")))
      )
    ]
    moments = await self._moments(session, user, contact, mention, tz)
    return PersonDossier(
      known=bool(person or contact or other_contacts or facts or life or events or moments),
      person=detail(person) if person else None,
      others=[],
      facts=facts,
      life=[event_brief(event) for event in reversed(life)],
      timeline=[event_brief(event) for event in events[:TIMELINE_MAX]],
      contact=_card(contact) if contact else None,
      other_contacts=[c.display_name for c in other_contacts],
      moments=moments,
    )

  async def _moments(self, session: AsyncSession, user: User, contact: Contact | None, mention: re.Pattern[str] | None, tz: ZoneInfo) -> list[PersonMoment]:
    now: datetime = utc_now()
    emails = {method.value.strip().lower() for method in contact.methods if method.kind == ContactMethodKind.email} if contact else set()
    calendar = await CalendarEventRepository.from_session(session).list_in_range(user.id, now - CALENDAR_BACK, now + CALENDAR_AHEAD, visible_only=True)
    moments = []
    for event in calendar:
      on = event.start_at.astimezone(tz).date() if event.start_at else event.start_date
      if on is not None and event.my_response != "declined" and _was_there(event, mention, emails):
        moments.append(PersonMoment(on=on, source="calendar", title=event.title))
    if contact is not None:
      for entry in await ContactInteractionRepository.from_session(session).list_for_contact(contact, limit=MOMENTS_MAX):
        moments.append(PersonMoment(on=entry.occurred_on, source="log", title=entry.event_title or entry.kind.value, note=entry.note))
    return sorted(moments, key=lambda moment: moment.on, reverse=True)[:MOMENTS_MAX]


def shown_people(people: Sequence[MemoryPerson], facts: Sequence[MemoryFact], shown: set[MemorySensitivity]) -> list[MemoryPerson]:
  """People to list without being asked: someone known only through facts that are held back is held back too."""
  sensitivities: dict[UUID, set[MemorySensitivity]] = {}
  for fact in facts:
    for person in fact.people:
      sensitivities.setdefault(person.id, set()).add(fact.sensitivity)
  return [person for person in people if person.id not in sensitivities or sensitivities[person.id] & shown]


memory_people_service = MemoryPeopleService()
