from dataclasses import dataclass

from notes.vault.exceptions import NoteNotFound, RevisionNotFound
from notes.vault.models import Revision
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class ReadRevisionCommand:
    viewer: str
    key: str
    revision: int


class ReadRevisionUseCase:
    """One kept state of a note, in full — to compare with the note as it is,
    or to restore. Within the same reach as the history it is in: a note the
    viewer may not edit is not found, and so is a revision that is not that
    note's."""

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: ReadRevisionCommand) -> Revision:
        found = await self._notes.revision(
            command.viewer, command.key, command.revision
        )
        if found is not None:
            return found
        # Which of the two is missing, for the message: the note out of reach
        # says nothing more than a note that is not there.
        if await self._notes.find(command.viewer, command.key) is None:
            raise NoteNotFound(command.key)
        raise RevisionNotFound(command.revision)
