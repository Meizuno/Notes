from collections.abc import Set
from dataclasses import dataclass, field

from notes.files.exceptions import FileNotFound
from notes.files.models import StoredFile, is_file_id
from notes.files.ports import FileRepository
from notes.vault.ports import NoteRepository


@dataclass(frozen=True)
class ReadFileCommand:
    viewer: str | None
    file_id: str
    # The sha256 hashes of the copies the caller holds already (its
    # If-None-Match): one of them is this file, and its bytes are not read.
    held: Set[str] = field(default_factory=frozenset)


@dataclass(frozen=True)
class ReadableFile:
    file: StoredFile
    # Anybody may read it — a PUBLIC note uses it — so a shared cache may
    # keep it too.
    public: bool
    # None when the caller holds these bytes already.
    data: bytes | None


class ReadFileUseCase:
    """An uploaded image, for whoever may read a note that uses it — the
    vault decides, through the one visibility rule — and for its uploader,
    who has it before any note does.

    Anybody else is told it is not there, exactly as about a file that is
    not: a PRIVATE note's picture must not say it exists.
    """

    def __init__(self, files: FileRepository, notes: NoteRepository) -> None:
        self._files = files
        self._notes = notes

    async def execute(self, command: ReadFileCommand) -> ReadableFile:
        if not is_file_id(command.file_id):
            raise FileNotFound()
        file = await self._files.find(command.file_id)
        if file is None:
            raise FileNotFound()
        reach = await self._notes.file_reach(command.viewer, file.id)
        if not reach.viewer and command.viewer != file.user_id:
            raise FileNotFound()
        if file.sha256 in command.held:
            return ReadableFile(file=file, public=reach.anyone, data=None)
        data = await self._files.data(file.id)
        if data is None:  # swept between the two reads
            raise FileNotFound()
        return ReadableFile(file=file, public=reach.anyone, data=data)
