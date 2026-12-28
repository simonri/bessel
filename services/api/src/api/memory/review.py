"""Work lists for keeping memory true and compact, over everything known rather than the part that fits an answer."""

import re
from collections.abc import Callable, Sequence
from datetime import datetime, timedelta
from uuid import UUID

import numpy as np

from api.memory.evidence import against
from api.memory.names import mention_of, part_of_name
from api.memory.people import brief as person_brief
from api.memory.schemas import EventBrief, FactPair, MemoryReview, PersonBrief, ProfileFact
from api.models.memory_fact import MemoryFact, MemoryStatus
from api.models.memory_person import MemoryPerson

LIST_MAX = 15
# Well above "bears on the same thing" (service.RELATED_MIN_SIMILARITY): these likely say the same.
DUPLICATE_MIN_SIMILARITY = 0.8
STALE_AFTER = timedelta(days=45)
STALE_MIN_IMPORTANCE = 4
GUESS_AFTER = timedelta(days=45)
_MONTHS = r"jan|feb|mar|apr|maj|may|jun|jul|aug|sep|okt|oct|nov|dec"
# "dag 15 dec", "vecka 30 nov-6 dec", "day 3 may", "2026-12-15"
_ONE_DAY = re.compile(rf"^(?:(?:dag|day|vecka|week)\s+\d{{1,2}}\s*(?:{_MONTHS})|\d{{4}}-\d{{2}}-\d{{2}})", re.IGNORECASE)


def tells_what_happened(fact: MemoryFact) -> bool:
  return bool(_ONE_DAY.match(fact.attribute.strip()))


def _last_known(fact: MemoryFact) -> datetime:
  return fact.confirmed_at or fact.created_at


def _duplicates(facts: Sequence[MemoryFact], vectors: dict[UUID, list[float]]) -> list[tuple[MemoryFact, MemoryFact, float]]:
  known = [fact for fact in facts if fact.id in vectors and not tells_what_happened(fact)]
  if len(known) < 2:
    return []
  matrix = np.array([vectors[fact.id] for fact in known], dtype=np.float32)
  norms = np.linalg.norm(matrix, axis=1, keepdims=True)
  matrix = np.divide(matrix, norms, out=np.zeros_like(matrix), where=norms > 0)
  similarity = np.triu(matrix @ matrix.T, k=1)
  pairs = [(known[i], known[j], float(similarity[i, j])) for i, j in np.argwhere(similarity >= DUPLICATE_MIN_SIMILARITY)]
  return sorted(pairs, key=lambda pair: -pair[2])


def _seems_about(fact: MemoryFact, mention: re.Pattern[str]) -> bool:
  """Named by the attribute or first in the sentence; named further in, the fact is more often about the user."""
  return bool(mention.search(fact.attribute) or mention.match(fact.statement.strip()))


def _unlinked(facts: Sequence[MemoryFact], people: Sequence[MemoryPerson]) -> list[MemoryFact]:
  mentions = [(person.id, mention_of([person.name, *person.aliases])) for person in people]
  return [
    fact
    for fact in facts
    if any(mention is not None and person_id not in {p.id for p in fact.people} and _seems_about(fact, mention) for person_id, mention in mentions)
  ]


def _same_name(people: Sequence[MemoryPerson]) -> list[list[PersonBrief]]:
  return [
    [person_brief(first), person_brief(second)]
    for i, first in enumerate(people)
    for second in people[i + 1 :]
    if any(part_of_name(a, b) or part_of_name(b, a) for a in (first.name, *first.aliases) for b in (second.name, *second.aliases))
  ]


def review(
  facts: Sequence[MemoryFact],
  people: Sequence[MemoryPerson],
  vectors: dict[UUID, list[float]],
  *,
  events: int,
  decisions: Sequence[EventBrief],
  now: datetime,
  brief: Callable[[MemoryFact], ProfileFact],
) -> MemoryReview:
  def briefs(found: Sequence[MemoryFact]) -> list[ProfileFact]:
    return [brief(fact) for fact in found[:LIST_MAX]]

  oldest_first = sorted(facts, key=_last_known)
  return MemoryReview(
    duplicates=[FactPair(first=brief(a), second=brief(b), similarity=round(s, 2)) for a, b, s in _duplicates(facts, vectors)[:LIST_MAX]],
    stale=briefs([f for f in oldest_first if f.importance >= STALE_MIN_IMPORTANCE and now - _last_known(f) > STALE_AFTER]),
    contested=briefs([f for f in facts if against(f.evidence)]),
    old_guesses=briefs([f for f in oldest_first if f.status == MemoryStatus.hypothesis and now - _last_known(f) > GUESS_AFTER]),
    events_as_facts=briefs([f for f in oldest_first if tells_what_happened(f)]),
    people_unlinked=briefs(_unlinked(facts, people)),
    same_name=_same_name(people)[:LIST_MAX],
    decisions_due=list(decisions[:LIST_MAX]),
    total_facts=len(facts),
    total_events=events,
  )
