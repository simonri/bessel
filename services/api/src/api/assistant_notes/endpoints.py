from uuid import UUID

from fastapi import APIRouter

from api.assistant_notes.repository import AssistantNoteRepository, AssistantNoteVersionRepository
from api.assistant_notes.schemas import AssistantNoteResponse, AssistantNotesResponse, AssistantNoteVersionResponse, AssistantNoteVersionsResponse
from api.exceptions import ResourceNotFound
from api.models.assistant_note import AssistantNote
from api.models.user import User
from api.postgres import AsyncSession, DBSession
from api.users.dependencies import CurrentDBUser

router = APIRouter(prefix="/assistant-notes", tags=["assistant-notes"])


def _response(note: AssistantNote) -> AssistantNoteResponse:
  return AssistantNoteResponse(key=note.key, content=note.content, updated_at=note.modified_at or note.created_at)


async def _note(session: AsyncSession, user: User, key: str) -> AssistantNote:
  note = await AssistantNoteRepository.from_session(session).get_for_key(user.id, key)
  if note is None:
    raise ResourceNotFound("Note not found")
  return note


@router.get(
  "",
  summary="List Assistant Notes",
  response_model=AssistantNotesResponse,
)
async def list_assistant_notes(session: DBSession, current_user: CurrentDBUser) -> AssistantNotesResponse:
  """What assistants saved over MCP to remember between conversations, e.g. the morning report's state."""
  notes = await AssistantNoteRepository.from_session(session).list_newest_first(current_user.id)
  return AssistantNotesResponse(
    notes=[_response(n) for n in notes],
  )


@router.get("/{key}/versions", summary="List Assistant Note Versions", response_model=AssistantNoteVersionsResponse)
async def list_assistant_note_versions(key: str, session: DBSession, current_user: CurrentDBUser) -> AssistantNoteVersionsResponse:
  """How a note read before each time it was replaced."""
  note = await _note(session, current_user, key)
  versions = await AssistantNoteVersionRepository.from_session(session).list_for_note(note)
  return AssistantNoteVersionsResponse(versions=[AssistantNoteVersionResponse.model_validate(v) for v in versions])


@router.post("/{key}/versions/{version_id}/restore", summary="Restore Assistant Note Version", response_model=AssistantNoteResponse)
async def restore_assistant_note_version(key: str, version_id: UUID, session: DBSession, current_user: CurrentDBUser) -> AssistantNoteResponse:
  """Makes a note read as it did before. What it said until now is kept as a version too."""
  note = await _note(session, current_user, key)
  version = await AssistantNoteVersionRepository.from_session(session).get_for_note(note, version_id)
  if version is None:
    raise ResourceNotFound("Version not found")
  return _response(await AssistantNoteRepository.from_session(session).save(current_user.id, key, version.content))
