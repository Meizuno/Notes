from dataclasses import dataclass

from notes.vault.exceptions import NoteNotFound
from notes.vault.models import UNSET, Note, Unset, Visibility, changes_from
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class UpdateNoteCommand:
    viewer: str
    key: str
    title: str | Unset = UNSET
    content: str | Unset = UNSET
    folder: str | Unset | None = UNSET
    description: str | Unset | None = UNSET
    visibility: Visibility | Unset = UNSET
    is_shared: bool | Unset = UNSET
    # The original's language. Translations are written by SaveTranslation.
    language: str | Unset = UNSET
    tags: tuple[str, ...] | Unset = UNSET
    status: str | Unset | None = UNSET
    # The API token the change comes through, by name: what its revision is
    # attributed to besides the viewer. None for the app itself.
    token: str | None = None


class UpdateNoteUseCase:
    """Writes only the fields given, within the viewer's scope.

    Any signed-in user may edit any PUBLIC or PROTECTED note — the shared
    workspace — but another user's PRIVATE note is out of reach, and reads
    as not found.

    The door every change to the note as written goes through — the editor,
    MCP's update_note and edit_note, a restore — so the state it replaces is
    always kept as a revision (NoteRepository.update), unless nothing changed.
    """

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: UpdateNoteCommand) -> Note:
        changes = changes_from(
            title=command.title,
            content=command.content,
            folder=command.folder,
            description=command.description,
            visibility=command.visibility,
            is_shared=command.is_shared,
            language=command.language,
            tags=command.tags,
            status=command.status,
        )
        updated = await self._notes.update(
            command.viewer, command.key, changes, token=command.token
        )
        if updated is None:
            raise NoteNotFound(command.key)
        return updated
