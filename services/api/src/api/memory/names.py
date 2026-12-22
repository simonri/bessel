"""Telling whether two names mean the same person."""

import re
from collections.abc import Iterable


def name_words(name: str) -> tuple[str, ...]:
  """'Anna 🌸 Berg-Lind' and 'anna berg lind' are the same words."""
  return tuple(re.findall(r"\w+", name.casefold()))


def same_name(name: str, others: Iterable[str]) -> bool:
  return name_words(name) in {name_words(other) for other in others}


def part_of_name(name: str, other: str) -> bool:
  """'Anna' is part of 'Anna Berg'."""
  words = name_words(name)
  return bool(words) and set(words) <= set(name_words(other))


def mention_of(names: Iterable[str]) -> re.Pattern[str] | None:
  """Any of the names as whole words, however they are cased. Swedish and English genitives count ('Annas', 'Anna's')."""
  written = {r"\W+".join(map(re.escape, words)) for name in names if (words := name_words(name)) and len("".join(words)) > 1}
  return re.compile(rf"(?<!\w)(?:{'|'.join(sorted(written))})(?:['’]?s)?(?!\w)", re.IGNORECASE) if written else None
