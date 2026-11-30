from dataclasses import dataclass

from notes.vault.exceptions import NoteNotFound
from notes.vault.models import Backlink
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class ListBacklinksCommand:
    viewer: str | None
    key: str
    # The note page asks by URL, which also opens is_shared notes, as
    # ReadNote's does; MCP keeps the tier scope only.
    by_link: bool = False
    # Each linking note is titled in it where it has a version in it.
    language: str | None = None


class ListBacklinksUseCase:
    """The notes that link to one — the "Linked from" list under a note —
    ordered by title. Only the notes the viewer may see are listed, and a
    note the viewer may not see has no list: it is not found, exactly as
    reading it is not."""

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: ListBacklinksCommand) -> list[Backlink]:
        found = await self._notes.backlinks(
            command.viewer,
            command.key,
            by_link=command.by_link,
            language=command.language,
        )
        if found is None:
            raise NoteNotFound(command.key)
        return found
