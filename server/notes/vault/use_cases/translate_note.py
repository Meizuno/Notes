from dataclasses import dataclass

from notes.vault.exceptions import NoteNotFound
from notes.vault.models import Note, language_of, translation_from
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class SaveTranslationCommand:
    viewer: str
    key: str
    language: str
    title: str
    content: str = ""
    description: str | None = None


class SaveTranslationUseCase:
    """The note in another language: a new version, or the old one
    rewritten. Whoever may edit the note may translate it — the same scope as
    UpdateNote — and the folder, visibility and links stay the note's.

    Returns the note in the version written. Refused (LanguageTaken) in the
    note's own language: that version is the note, edited by UpdateNote.
    """

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: SaveTranslationCommand) -> Note:
        draft = translation_from(
            language=command.language,
            title=command.title,
            content=command.content,
            description=command.description,
        )
        saved = await self._notes.save_translation(command.viewer, command.key, draft)
        if saved is None:
            raise NoteNotFound(command.key)
        return saved


@dataclass(frozen=True)
class DeleteTranslationCommand:
    viewer: str
    key: str
    language: str


class DeleteTranslationUseCase:
    """Removes one version in another language; the note and its other
    versions stay. A version that is not there reads as a note not found,
    as a note the viewer may not edit does."""

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: DeleteTranslationCommand) -> str:
        language = language_of(command.language)
        deleted = await self._notes.delete_translation(
            command.viewer, command.key, language
        )
        if not deleted:
            raise NoteNotFound(command.key)
        return language
