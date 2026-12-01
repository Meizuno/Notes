from datetime import timedelta
from typing import Protocol

from notes.files.models import Image, StoredFile


class FileRepository(Protocol):
    """The uploaded images, their bytes kept apart from what is known about
    them.

    Nothing here decides who may read a file. That is whoever may read a note
    using it — the vault's to say (NoteRepository.file_reach), through the
    one visibility rule — or the uploader.
    """

    async def save(self, owner: str, image: Image) -> StoredFile:
        """Keeps the image as the owner's. Bytes the owner has uploaded
        before are that file again, its upload time renewed, never a copy:
        one file per owner and sha256."""

    async def find(self, file_id: str) -> StoredFile | None:
        """What is known about a file, without its bytes."""

    async def data(self, file_id: str) -> bytes | None:
        """A file's bytes; None when it is not there (any more)."""

    async def sweep(self, grace: timedelta, owner: str | None = None) -> int:
        """Removes the uploads uploaded more than `grace` ago that no live
        note or version of one uses — only `owner`'s, when one is named.
        How many went."""
