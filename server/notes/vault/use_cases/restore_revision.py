from dataclasses import dataclass

from notes.vault.models import UNSET, Note
from notes.vault.ports import NoteRepository
from notes.vault.use_cases.read_revision import (
    ReadRevisionCommand,
    ReadRevisionUseCase,
)
from notes.vault.use_cases.translate_note import (
    SaveTranslationCommand,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteCommand, UpdateNoteUseCase


@dataclass(frozen=True)
class RestoreRevisionCommand:
    viewer: str
    key: str
    revision: int
    # The API token it comes through, by name; None for the app itself.
    token: str | None = None


class RestoreRevisionUseCase:
    """Puts a kept state back: the version it is of reads as it did then.

    It is a write like any other, through UpdateNote or SaveTranslation, so
    the state it replaces is kept in its turn and the restore can itself be
    undone; a restore that changes nothing keeps nothing.

    What comes back is the text and where it is filed — the title,
    description and text, and for the note as written its folder, tags and
    status. Who may read the note — its visibility and sharing — stays as it
    is now: going back to an old text must never publish a note somebody
    has since made private. Its language stays too; a translation restored
    into what has since become the note's own language is refused
    (LanguageTaken), as writing one would be.
    """

    def __init__(self, notes: NoteRepository) -> None:
        self._read = ReadRevisionUseCase(notes)
        self._update = UpdateNoteUseCase(notes)
        self._translate = SaveTranslationUseCase(notes)

    async def execute(self, command: RestoreRevisionCommand) -> Note:
        revision = await self._read.execute(
            ReadRevisionCommand(command.viewer, command.key, command.revision)
        )
        if not revision.original:
            return await self._translate.execute(
                SaveTranslationCommand(
                    viewer=command.viewer,
                    key=revision.note_id,
                    language=revision.language,
                    title=revision.title,
                    content=revision.content,
                    description=revision.description,
                    token=command.token,
                )
            )
        return await self._update.execute(
            UpdateNoteCommand(
                viewer=command.viewer,
                key=revision.note_id,
                title=revision.title,
                content=revision.content,
                description=revision.description,
                folder=revision.folder,
                tags=UNSET if revision.tags is None else revision.tags,
                status=revision.status,
                token=command.token,
            )
        )
