from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import UnaryExpression, delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from api.common.repository.base import RepositoryBase, RepositoryIDMixin, RepositoryUserMixin
from api.common.utils import utc_now
from api.models.assistant_note import AssistantNote
from api.models.assistant_note_version import AssistantNoteVersion

VERSIONS_KEPT = 50


class AssistantNoteRepository(
  RepositoryBase[AssistantNote],
  RepositoryIDMixin[AssistantNote, UUID],
  RepositoryUserMixin[AssistantNote],
):
  model = AssistantNote

  async def list_newest_first(self, user_id: UUID) -> list[AssistantNote]:
    return list(await self.list_for_user(user_id, order_by=func.coalesce(AssistantNote.modified_at, AssistantNote.created_at).desc()))

  async def get_for_key(self, user_id: UUID, key: str) -> AssistantNote | None:
    statement = self.get_base_statement().where(AssistantNote.user_id == user_id, AssistantNote.key == key, AssistantNote.deleted_at.is_(None))
    return await self.get_one_or_none(statement)

  async def save(self, user_id: UUID, key: str, content: str) -> AssistantNote:
    """Replaces the note under `key`, creating it the first time. What it said before is kept as a version."""
    statement = self.get_base_statement().where(AssistantNote.user_id == user_id, AssistantNote.key == key).with_for_update()
    previous = await self.get_one_or_none(statement.execution_options(populate_existing=True))
    if previous is not None and previous.content != content:
      versions = AssistantNoteVersionRepository.from_session(self.session)
      await versions.keep(previous)
    statement = (
      pg_insert(AssistantNote)
      .values(user_id=user_id, key=key, content=content)
      .on_conflict_do_update(
        constraint="assistant_notes_user_id_key_key",
        set_={"content": content, "modified_at": utc_now(), "deleted_at": None},
      )
      .returning(AssistantNote)
      .execution_options(populate_existing=True)
    )
    return (await self.session.execute(statement)).scalar_one()


class AssistantNoteVersionRepository(RepositoryBase[AssistantNoteVersion], RepositoryIDMixin[AssistantNoteVersion, UUID]):
  model = AssistantNoteVersion

  async def keep(self, note: AssistantNote) -> None:
    """Keeps how `note` reads now, and only its latest versions."""
    await self.create(AssistantNoteVersion(note_id=note.id, content=note.content, saved_at=note.modified_at or note.created_at), flush=True)
    latest = select(AssistantNoteVersion.id).where(AssistantNoteVersion.note_id == note.id).order_by(*self._newest_first()).limit(VERSIONS_KEPT)
    await self.session.execute(delete(AssistantNoteVersion).where(AssistantNoteVersion.note_id == note.id, AssistantNoteVersion.id.not_in(latest)))

  async def list_for_note(self, note: AssistantNote) -> Sequence[AssistantNoteVersion]:
    return await self.get_all(self.get_base_statement().where(AssistantNoteVersion.note_id == note.id).order_by(*self._newest_first()))

  async def get_for_note(self, note: AssistantNote, version_id: UUID) -> AssistantNoteVersion | None:
    return await self.get_one_or_none(self.get_base_statement().where(AssistantNoteVersion.note_id == note.id, AssistantNoteVersion.id == version_id))

  @staticmethod
  def _newest_first() -> tuple[UnaryExpression[datetime], UnaryExpression[datetime]]:
    return AssistantNoteVersion.saved_at.desc(), AssistantNoteVersion.created_at.desc()
