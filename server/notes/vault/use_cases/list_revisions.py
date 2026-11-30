from dataclasses import dataclass

from notes.vault.exceptions import NoteNotFound
from notes.vault.models import RevisionSummary, language_of
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class ListRevisionsCommand:
    viewer: str
    key: str
    # Whose history: None, or the note's own language, for the note as
    # written; another language for its version in it — one since deleted
    # included, whose last state was kept.
    language: str | None = None


class ListRevisionsUseCase:
    """One version's history, newest first: every state of it a change
    replaced, with who made the change, how, and when.

    Only for whoever may edit the note — the scope UpdateNote writes in, never
    a reader by link or of a PUBLIC note: an old state may hold what was taken
    out of the note on purpose. A note out of that reach is not found.
    """

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: ListRevisionsCommand) -> list[RevisionSummary]:
        language = None if command.language is None else language_of(command.language)
        found = await self._notes.revisions(command.viewer, command.key, language)
        if found is None:
            raise NoteNotFound(command.key)
        return found
