from collections.abc import Sequence
from typing import Any

from api.memory.schemas import Evidence

MAX_EVIDENCE = 20
USER = "user"


def merged_evidence(existing: Sequence[dict[str, Any]], added: Sequence[Evidence]) -> list[dict[str, Any]]:
  """Both, without repeats. Past the limit the oldest go first, but never what the user said."""
  merged = list(existing)
  for item in added:
    entry = item.model_dump(mode="json", exclude_defaults=True)
    if entry not in merged:
      merged.append(entry)
  while len(merged) > MAX_EVIDENCE:
    merged.pop(next((i for i, entry in enumerate(merged) if entry["source"] != USER), 0))
  return merged


def against(evidence: Sequence[dict[str, Any]]) -> int:
  return sum(bool(entry.get("against")) for entry in evidence)


def user_said_so(evidence: Sequence[dict[str, Any]]) -> bool:
  return any(entry["source"].strip().casefold() == USER and not entry.get("against") for entry in evidence)
