from dataclasses import dataclass

from notes.vault.models import Note
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class ExportNotesCommand:
    # Signed in: an export is a reader's own copy of what they may read.
    viewer: str
    # A folder and everything below it; empty for the whole vault.
    folder: str = ""


class ExportNotesUseCase:
    """Every version of every note the viewer may read, under a folder or in
    the whole vault, for the zip of Markdown files (vault/export.py).

    The tier scope, as a listing has it: the viewer's own PRIVATE notes,
    nobody else's, and no note that is only shared by link — a link opens
    one note, not a way to take it along with the rest.
    """

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: ExportNotesCommand) -> list[Note]:
        return await self._notes.every_version(command.viewer, command.folder)
