from dataclasses import dataclass

from notes.vault.exceptions import NoteNotFound
from notes.vault.models import NoteSummary
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class ListTagsCommand:
    viewer: str | None


class ListTagsUseCase:
    """Every tag on a note the viewer may see, with how many carry it — the
    sidebar's tags, and the editor's suggestions."""

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: ListTagsCommand) -> list[tuple[str, int]]:
        return await self._notes.tag_counts(command.viewer)


@dataclass(frozen=True)
class ReadRelatedCommand:
    viewer: str | None
    key: str
    language: str | None = None


class ReadRelatedUseCase:
    """Notes that share a tag with this one, the most in common first: what
    else the vault holds on the same subject, wherever it is filed. A note
    without tags has none; a note out of reach is not found."""

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes

    async def execute(self, command: ReadRelatedCommand) -> list[NoteSummary]:
        related = await self._notes.related(
            command.viewer, command.key, command.language
        )
        if related is None:
            raise NoteNotFound(command.key)
        return related
