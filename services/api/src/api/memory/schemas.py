from calendar import monthrange
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, model_validator

from api.common.schemas import Schema
from api.models.memory_event import DatePrecision, MemoryEventCategory, MemoryEventKind
from api.models.memory_fact import MemoryKind, MemorySensitivity, MemoryStatus

Area = Annotated[
  str,
  Field(
    min_length=1,
    max_length=100,
    pattern=r"^[^/\s][^/]*(/[^/\s][^/]*)*$",
    description=(
      "Where the fact belongs, as a path from general to specific, e.g. "
      + "'kropp/kläder', 'sömn', 'människor/familj', 'pengar/mål'. Reuse an existing area when one fits; "
      + "add a deeper one when it doesn't."
    ),
  ),
]
Attribute = Annotated[
  str,
  Field(
    min_length=1,
    max_length=200,
    description=(
      "What the fact is about, short and specific, e.g. 'skostorlek', 'insomning vardagar', 'mamma'. "
      + "One current fact per attribute within an area: a new value for it replaces the old one."
    ),
  ),
]
Statement = Annotated[str, Field(min_length=1, max_length=1000, description="The fact itself, one or two sentences.")]
Importance = Annotated[
  int,
  Field(ge=1, le=5, description="5 shapes most days and is always in the profile; 4 is in the profile; 1-3 are found by search."),
]


PersonName = Annotated[str, Field(min_length=1, max_length=200, pattern=r"\w")]
PeopleNames = Annotated[
  list[PersonName],
  Field(
    max_length=20,
    description=(
      "Everyone besides the user it is about, by name, e.g. ['Anna']. It is shown on their page, so leave out whoever it only names: "
      + "'Eats what mum cooks' is about the user. Someone new is added; use the full name when two people share a first name."
    ),
  ),
]


class Evidence(Schema):
  source: str = Field(max_length=50, description="Where it came from, e.g. 'user', 'sleep', 'calendar', 'tasks', 'gmail'.")
  ref: str | None = Field(default=None, max_length=200, description="What to look it up by: a date, an id or a link.")
  day: date | None = Field(default=None, description="The day it was seen or said.")
  note: str | None = Field(default=None, max_length=300, description="What it showed, in a few words.")
  against: bool = Field(default=False, description="True when it speaks against the fact.")


class MemoryFactSchema(Schema):
  id: UUID
  area: str
  attribute: str
  statement: str
  kind: MemoryKind
  status: MemoryStatus
  importance: int
  sensitivity: MemorySensitivity
  evidence: list[Evidence]
  valid_from: date | None
  valid_to: date | None = Field(description="Set once the fact stopped being true; empty while it holds.")
  superseded_by_id: UUID | None
  confirm_count: int
  confirmed_at: datetime | None
  people: list[str] = Field(description="Who it is about, besides the user.")
  created_at: datetime
  updated_at: datetime


class ProfileFact(Schema):
  id: UUID
  attribute: str
  statement: str
  status: MemoryStatus
  confirmed_on: date | None = Field(default=None, description="When it was last said or seen to be true; the older, the more it needs checking.")


class ProfileArea(Schema):
  area: str
  facts: list[ProfileFact]


class AreaCount(Schema):
  area: str
  facts: int


class SensitivityCount(Schema):
  sensitivity: MemorySensitivity
  facts: int


class PersonBrief(Schema):
  id: UUID
  name: str
  aliases: list[str]
  relation: str | None = Field(description="Who they are to the user.")
  contact_id: UUID | None = Field(default=None, description="Their entry in the address book.")


class Social(Schema):
  platform: str = Field(min_length=1, max_length=50, description="'Instagram', 'X', 'LinkedIn', 'TikTok'...")
  handle: str | None = Field(default=None, max_length=200, description="The user name, without @.")
  url: str | None = Field(default=None, max_length=500, pattern=r"^https?://")
  note: str | None = Field(default=None, max_length=300, description="What it is, when there are several: 'jokes about dates'.")


Birthday = Annotated[str, Field(pattern=r"^(\d{4}|-)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$", description="YYYY-MM-DD, or --MM-DD when the year isn't known.")]


class PersonDetail(PersonBrief):
  birthday: str | None
  lives_in: str | None
  socials: list[Social]


class EventBrief(Schema):
  id: UUID
  kind: MemoryEventKind
  about: str | None = Field(description="Whose life it is part of; empty for the user's own.")
  category: MemoryEventCategory
  precision: DatePrecision = Field(description="How much of the dates is known; with 'year' the month and day mean nothing.")
  approximate: bool
  happened_on: date
  ended_on: date | None
  title: str
  detail: str | None
  importance: int
  sensitivity: MemorySensitivity
  people: list[str]
  review_on: date | None = Field(description="For a decision: when to look back at it.")
  outcome: str | None = Field(description="For a decision looked back at: how it turned out.")


class MemoryProfile(Schema):
  profile: list[ProfileArea] = Field(description="What matters most (importance 4-5), by area. Hypotheses are marked.")
  areas: list[AreaCount] = Field(description="Every area known about, with how many current facts each holds.")
  recently_changed: list[ProfileFact] = Field(description="Facts added or changed in the last 7 days, the most important first; the rest are found by search.")
  timeline: list[EventBrief] = Field(description="What happened lately and what is coming, newest first; get_timeline has the rest.")
  people: list[PersonBrief] = Field(description="People in the user's life. get_person tells everything about one, also people not listed here.")
  withheld: list[SensitivityCount] = Field(
    default_factory=list,
    description="Profile facts left out because they are sensitive; ask for a kind with `sensitive` when the task needs it.",
  )
  total_facts: int
  truncated: bool = Field(description="True when the profile hit its size limit; search_memory finds the rest.")


class NewFact(Schema):
  people: PeopleNames = Field(default_factory=list)
  area: Area
  attribute: Attribute
  statement: Statement
  kind: MemoryKind = Field(
    description="stated: the user said it. observed: seen in their data. inferred: your conclusion. corrected: the user fixed it.",
  )
  status: MemoryStatus | None = Field(
    default=None,
    description="Leave empty: inferred facts start as hypotheses, everything else as confirmed.",
  )
  importance: Importance = 3
  sensitivity: MemorySensitivity = MemorySensitivity.normal
  evidence: list[Evidence] = Field(default_factory=list, max_length=10)
  valid_from: date | None = Field(default=None, description="Since when it has been true, if known.")
  based_on: list[UUID] = Field(
    default_factory=list,
    max_length=20,
    description=(
      "The current facts you checked this against. Required for an inferred fact: search memory for everything that "
      + "bears on the conclusion (where they live, what they pay, what they said) before drawing it."
    ),
  )


RememberOutcome = Literal["added", "known", "conflict", "unchecked"]


class RememberResult(Schema):
  outcome: RememberOutcome = Field(
    description=(
      "added: stored. known: the same fact was already there, so it was confirmed and its evidence merged. "
      + "conflict: another fact about this attribute is current; nothing was stored, use revise_memory on it. "
      + "unchecked: an inference without based_on naming current facts; nothing was stored, search memory and try again."
    ),
  )
  fact: MemoryFactSchema | None = Field(description="What was stored or confirmed, or the fact in conflict; empty when unchecked.")
  similar: list[ProfileFact] = Field(
    default_factory=list,
    description="Current facts that look related. Merge into one of them with revise_memory instead of keeping both.",
  )


class RememberResponse(Schema):
  results: list[RememberResult]


ReviseAction = Literal["confirm", "doubt", "update", "supersede", "merge", "reject", "end"]


class FactChange(Schema):
  fact_id: UUID
  action: ReviseAction = Field(
    description=(
      "confirm: still true (adds evidence; your own conclusion counts as confirmed once the user says so or three "
      + "observations support it). doubt: something speaks against it (adds that as evidence, and a conclusion may fall back to a "
      + "hypothesis). update: fix it in place (wording, area, importance). "
      + "supersede: it changed; the old one closes and the new statement takes over. "
      + "merge: fold this fact into into_id, which keeps one combined statement. reject: a hypothesis turned out wrong. "
      + "end: no longer true and nothing replaces it."
    ),
  )
  statement: Statement | None = Field(default=None, description="The new wording, for update, supersede or the merged fact.")
  area: Area | None = None
  attribute: Attribute | None = None
  importance: Importance | None = None
  sensitivity: MemorySensitivity | None = None
  kind: MemoryKind | None = Field(default=None, description="For supersede and update, e.g. 'corrected' when the user fixed it.")
  evidence: list[Evidence] = Field(default_factory=list, max_length=10)
  people: PeopleNames | None = Field(default=None, description="For update: replaces who the fact is about. Kept when left out.")
  into_id: UUID | None = Field(default=None, description="For merge: the fact that stays.")
  ended_on: date | None = Field(default=None, description="For end and supersede: when it stopped being true. Defaults to today.")


class ReviseResult(Schema):
  fact_id: UUID
  action: ReviseAction
  error: str | None = Field(default=None, description="Why this change was not made; the others still were.")
  fact: MemoryFactSchema | None = Field(default=None, description="The fact that holds now after the change.")


class ReviseResponse(Schema):
  results: list[ReviseResult]


class MemoryFactsResponse(Schema):
  facts: list[MemoryFactSchema]


class MemoryFactUpdate(Schema):
  """A correction from the user on the web."""

  area: Area | None = None
  attribute: Attribute | None = None
  statement: Statement | None = None
  importance: Importance | None = None


class NewEvent(Schema):
  about: PersonName | None = Field(
    default=None,
    description=(
      "Set for something in someone else's life, not the user's: where they were born, moved, worked, whom they were with. "
      + "Leave out when the user was part of it, and use `people`."
    ),
  )
  category: MemoryEventCategory = MemoryEventCategory.other
  precision: DatePrecision = Field(default=DatePrecision.day, description="'year' or 'month' when that is all that is known; never make up a day.")
  approximate: bool = Field(default=False, description="True for 'around 2009'.")
  happened_on: date = Field(description="The day it happened or will happen, or began.")
  ended_on: date | None = Field(default=None, description="The last day, for something longer such as a trip.")
  title: str = Field(min_length=1, max_length=300, description="What happened, in a few words: 'Flew home from Vietnam'.")
  detail: str | None = Field(default=None, max_length=4000, description="What is worth knowing about it later.")
  kind: MemoryEventKind = Field(
    default=MemoryEventKind.event,
    description=(
      "event: one thing that happened, also when a diary entry tells it: only events reach the page of the people in them. "
      + "day: the diary entry summing up a whole day, one per day. chapter: the story of a week, a month or a year, from "
      + "happened_on to ended_on. Saving a day or a chapter again replaces it."
    ),
  )
  people: PeopleNames = Field(default_factory=list)
  review_on: date | None = Field(
    default=None, description="For a decision (category decision, with the options and what the user expects in detail): when to look back at it."
  )
  outcome: str | None = Field(default=None, max_length=2000, description="For a decision looked back at: how it turned out, against what was expected.")
  importance: int = Field(default=3, ge=1, le=5, description="5 a turning point in life, 4 worth remembering in years, 3 this month, 1-2 everyday.")
  sensitivity: MemorySensitivity = MemorySensitivity.normal
  evidence: list[Evidence] = Field(default_factory=list, max_length=10)
  event_id: UUID | None = Field(default=None, description="Set to correct an event already stored: everything here replaces it.")

  @model_validator(mode="after")
  def _in_order(self) -> "NewEvent":
    if self.ended_on is not None and self.ended_on < self.happened_on:
      raise ValueError("ended_on must not be before happened_on")
    if self.kind == MemoryEventKind.chapter and self.ended_on is None:
      raise ValueError("a chapter needs ended_on, the last day it covers")
    if self.kind == MemoryEventKind.chapter and self.about is not None:
      raise ValueError("a chapter is about the user's own life")
    if self.kind == MemoryEventKind.day and (self.about is not None or self.precision != DatePrecision.day):
      raise ValueError("a diary entry is about one of the user's own days")
    # What isn't known is stored the same way every time, so the same event told again is recognised.
    if self.precision == DatePrecision.year:
      self.happened_on = self.happened_on.replace(month=1, day=1)
      self.ended_on = self.ended_on and self.ended_on.replace(month=12, day=31)
    elif self.precision == DatePrecision.month:
      self.happened_on = self.happened_on.replace(day=1)
      self.ended_on = self.ended_on and self.ended_on.replace(day=monthrange(self.ended_on.year, self.ended_on.month)[1])
    return self


class SavedEvent(Schema):
  outcome: Literal["added", "updated"]
  event: EventBrief


class SaveEventsResponse(Schema):
  results: list[SavedEvent]


class MemoryChangeSchema(Schema):
  id: UUID
  created_at: datetime
  subject: Literal["fact", "event", "person"]
  action: Literal["added", "changed", "replaced", "ended"]
  title: str
  before: str | None = Field(description="How it read before; empty when it was added.")
  after: str | None = Field(description="How it reads now; empty when it was replaced or ended.")
  sensitivity: MemorySensitivity
  undone: bool
  can_undo: bool


class MemoryChangesResponse(Schema):
  changes: list[MemoryChangeSchema]


class MemoryEventsResponse(Schema):
  events: list[EventBrief]
  total: int


class PersonUpdate(Schema):
  name: PersonName | None = None
  aliases: list[PersonName] | None = Field(default=None, max_length=20)
  relation: str | None = Field(default=None, max_length=300)
  birthday: Birthday | None = None
  lives_in: str | None = Field(default=None, max_length=200)
  socials: list[Social] | None = Field(default=None, max_length=20)
  contact_id: UUID | None = None


class PersonFact(Schema):
  id: UUID
  area: str
  attribute: str
  statement: str
  kind: MemoryKind
  status: MemoryStatus
  importance: int
  sensitivity: MemorySensitivity
  confirmed_on: date | None
  mentioned: bool = Field(description="True when it only mentions the name, so it may be about someone else.")


class PersonCard(Schema):
  """What the address book has on someone."""

  id: UUID
  name: str
  nickname: str | None
  organization: str | None
  job_title: str | None
  phones: list[str]
  emails: list[str]
  addresses: list[str]
  birthday: str | None = Field(description="YYYY-MM-DD, or --MM-DD without a year.")
  notes: str | None
  tags: list[str]


class PersonMoment(Schema):
  on: date
  source: Literal["calendar", "log"]
  title: str
  note: str | None = None


class PersonDossier(Schema):
  known: bool = Field(description="False when nothing at all is known under this name: say so, and ask rather than guess.")
  person: PersonDetail | None = Field(description="Empty for someone only in the address book or the calendar.")
  others: list[PersonBrief] = Field(description="Others the name could mean. When `person` is empty and there are several, ask which one.")
  facts: list[PersonFact]
  life: list[EventBrief] = Field(description="Their own life, oldest first: where they were born, moved, worked, and what they have told.")
  timeline: list[EventBrief] = Field(description="What the user and they did together, newest first. Diary entries and chapters are never here.")
  contact: PersonCard | None
  other_contacts: list[str] = Field(description="More people in the address book by this name.")
  moments: list[PersonMoment] = Field(description="Calendar events with them, past and coming, and what was logged after meeting them, newest first.")


class PeopleResponse(Schema):
  people: list[PersonBrief]


class FactPair(Schema):
  first: ProfileFact
  second: ProfileFact
  similarity: float


class MemoryReview(Schema):
  """Work lists for keeping memory true and compact. Each holds the worst first and is cut short; run it again after."""

  duplicates: list[FactPair] = Field(description="Facts so close in meaning that they likely say the same: merge them.")
  stale: list[ProfileFact] = Field(description="Important facts nobody has confirmed for a long time, oldest first: check them, or ask the user.")
  contested: list[ProfileFact] = Field(description="Facts with evidence against them: settle them.")
  old_guesses: list[ProfileFact] = Field(description="Hypotheses that never got support: reject or test them.")
  events_as_facts: list[ProfileFact] = Field(description="Facts that tell what happened one day: save them with save_events, then end them.")
  people_unlinked: list[ProfileFact] = Field(
    description="Facts that seem to be about someone they aren't linked to: update `people` if so, and leave those that are about the user."
  )
  same_name: list[list[PersonBrief]] = Field(description="People who may be the same person.")
  decisions_due: list[EventBrief] = Field(description="Decisions whose day to look back has come: ask how it turned out and save the outcome.")
  total_facts: int
  total_events: int
