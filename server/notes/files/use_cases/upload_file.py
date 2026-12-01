from dataclasses import dataclass

from notes.files.models import (
    ORPHAN_GRACE,
    StoredFile,
    alt_text,
    image_from,
    image_markdown,
)
from notes.files.ports import FileRepository


@dataclass(frozen=True)
class UploadFileCommand:
    owner: str
    data: bytes
    # The name it was uploaded under, for the alt text; never its type.
    name: str = ""


@dataclass(frozen=True)
class UploadedFile:
    file: StoredFile
    # `![alt](/api/files/<id>)`, ready to put in a note.
    markdown: str


class UploadFileUseCase:
    """Keeps an image a signed-in user is putting into a note.

    The bytes decide what it is (models.image_from): a PNG, JPEG, GIF, WebP
    or AVIF of at most MAX_FILE_BYTES, or a refusal. Until a note uses it,
    only its uploader can read it.
    """

    def __init__(self, files: FileRepository) -> None:
        self._files = files

    async def execute(self, command: UploadFileCommand) -> UploadedFile:
        image = image_from(command.data)
        # There is no cron, so each upload sweeps up after its uploader:
        # their uploads that no note has used for ORPHAN_GRACE. Before the
        # save, so a picture uploaded again (the same file, dedupe) is
        # renewed rather than swept on its way back.
        await self._files.sweep(ORPHAN_GRACE, owner=command.owner)
        stored = await self._files.save(command.owner, image)
        return UploadedFile(
            file=stored,
            markdown=image_markdown(alt_text(command.name), stored.url),
        )
