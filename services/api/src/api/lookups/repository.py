from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import ColumnElement, String, cast, func, or_
from sqlalchemy.dialects.postgresql import JSONPATH

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.models.lookup import Lookup

# pg_trgm similarity from which two questions are about the same thing in other words.
ALIKE = 0.4


class LookupRepository(
  RepositoryBase[Lookup],
  RepositoryIDMixin[Lookup, UUID],
  RepositoryUserMixin[Lookup],
):
  model = Lookup

  async def open(self, user_id: UUID) -> Sequence[Lookup]:
    statement = self.get_base_statement().where(Lookup.user_id == user_id, Lookup.closed_at.is_(None))
    return await self.get_all(statement.order_by(Lookup.created_at, Lookup.id))

  async def closed(self, user_id: UUID, search: str | None, limit: int, page: int = 1) -> tuple[list[Lookup], int]:
    """The latest closed first, with every word of `search` somewhere in the conversation."""
    statement = self.get_base_statement().where(Lookup.user_id == user_id, Lookup.closed_at.is_not(None))
    for word in (search or "").split():
      statement = statement.where(self._says(word))
    return await self.paginate(statement.order_by(Lookup.closed_at.desc()), limit=limit, page=page)

  def _says(self, word: str) -> ColumnElement[bool]:
    said = (func.jsonb_path_query_array(Lookup.entries, cast(path, JSONPATH)) for path in ("$[*].text", "$[*].details"))
    return or_(*(cast(texts, String).icontains(word, autoescape=True) for texts in said))

  async def alike(self, user_id: UUID, text: str) -> Sequence[Lookup]:
    """Asked before in much the same words, the most alike first."""
    likeness = func.similarity(Lookup.question, text)
    statement = self.get_base_statement().where(Lookup.user_id == user_id, likeness >= ALIKE)
    return await self.get_all(statement.order_by(likeness.desc(), Lookup.created_at.desc()).limit(5))

  async def locked(self, lookup_id: UUID, user_id: UUID) -> Lookup | None:
    """Held until the transaction ends, so an answer and a new question can't overwrite each other."""
    statement = self.get_base_statement().where(Lookup.id == lookup_id, Lookup.user_id == user_id)
    return await self.get_one_or_none(statement.with_for_update())
