"""Uploading and reading a file, decided against the fakes: who may read one
is whoever may read a note that uses it, or its uploader."""

from datetime import timedelta

import pytest

from notes.files.exceptions import FileNotFound, UnsupportedImage
from notes.files.models import ORPHAN_GRACE
from notes.files.use_cases.read_file import (
    ReadableFile,
    ReadFileCommand,
    ReadFileUseCase,
)
from notes.files.use_cases.upload_file import UploadFileCommand, UploadFileUseCase
from notes.vault.models import Visibility
from tests.fakes import FakeClock, FakeFileRepository, FakeNoteRepository
from tests.files import images

ALICE, BOB = "alice", "bob"


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def notes(clock: FakeClock) -> FakeNoteRepository:
    return FakeNoteRepository(clock)


@pytest.fixture
def files(notes: FakeNoteRepository, clock: FakeClock) -> FakeFileRepository:
    return FakeFileRepository(notes, clock)


async def _upload(
    files: FakeFileRepository, owner: str = ALICE, data: bytes | None = None
):
    return await UploadFileUseCase(files).execute(
        UploadFileCommand(owner=owner, data=data or images.png(), name="shot.png")
    )


class TestUploading:
    async def test_answers_with_the_markdown_that_shows_it(self, files):
        uploaded = await _upload(files)
        assert uploaded.markdown == f"![shot](/api/files/{uploaded.file.id})"
        assert (uploaded.file.mime, uploaded.file.width, uploaded.file.height) == (
            "image/png",
            3,
            2,
        )

    async def test_the_same_bytes_are_the_same_file_per_owner(self, files):
        first = await _upload(files)
        assert (await _upload(files)).file.id == first.file.id
        assert (await _upload(files, BOB)).file.id != first.file.id

    async def test_refuses_what_is_not_an_image_before_keeping_anything(self, files):
        with pytest.raises(UnsupportedImage):
            await _upload(files, data=images.SVG)
        assert files.rows == {}
        assert files.calls == []

    async def test_sweeps_the_uploaders_own_leftovers_first(self, files, clock):
        left = await _upload(files, data=images.png(1, 1))
        theirs = await _upload(files, BOB, data=images.png(1, 1))
        clock.advance(ORPHAN_GRACE + timedelta(seconds=1))
        await _upload(files, data=images.png(2, 2))
        assert files.calls[-2:] == [f"sweep:{ALICE}", "save"]
        assert left.file.id not in files.rows
        assert theirs.file.id in files.rows

    async def test_uploading_it_again_renews_its_grace(self, files, clock):
        first = await _upload(files)
        clock.advance(ORPHAN_GRACE - timedelta(days=1))
        assert (await _upload(files)).file.id == first.file.id
        clock.advance(timedelta(days=2))
        assert await files.sweep(ORPHAN_GRACE) == 0
        assert first.file.id in files.rows

    async def test_a_leftover_already_swept_is_stored_afresh(self, files, clock):
        first = await _upload(files)
        clock.advance(ORPHAN_GRACE + timedelta(seconds=1))
        again = await _upload(files)
        # Swept before the save, so what the editor is handed is there.
        assert list(files.rows) == [again.file.id]
        assert again.file.sha256 == first.file.sha256


class TestReading:
    async def _read(
        self,
        files: FakeFileRepository,
        notes: FakeNoteRepository,
        viewer: str | None,
        file_id: str,
    ) -> ReadableFile:
        command = ReadFileCommand(viewer, file_id)
        return await ReadFileUseCase(files, notes).execute(command)

    async def test_the_uploader_before_any_note_uses_it_and_nobody_else(
        self, files, notes
    ):
        file = (await _upload(files)).file
        readable = await self._read(files, notes, ALICE, file.id)
        assert (readable.data, readable.public) == (images.png(), False)
        for stranger in (BOB, None):
            with pytest.raises(FileNotFound):
                await self._read(files, notes, stranger, file.id)

    @pytest.mark.parametrize(
        ("visibility", "shared", "bob", "anybody", "public"),
        [
            (Visibility.PRIVATE, False, False, False, False),
            (Visibility.PRIVATE, True, True, True, False),
            (Visibility.PROTECTED, False, True, False, False),
            (Visibility.PUBLIC, True, True, True, True),
        ],
    )
    async def test_whoever_may_read_a_note_that_uses_it(
        self, files, notes, visibility, shared, bob, anybody, public
    ):
        file = (await _upload(files)).file
        notes.add(
            slug="n",
            owner=ALICE,
            content=f"![x]({file.url})",
            visibility=visibility,
            is_shared=shared,
        )
        assert (await self._read(files, notes, ALICE, file.id)).public is public
        for viewer, allowed in ((BOB, bob), (None, anybody)):
            if allowed:
                assert (await self._read(files, notes, viewer, file.id)).data
            else:
                with pytest.raises(FileNotFound):
                    await self._read(files, notes, viewer, file.id)

    async def test_a_deleted_note_lends_it_to_nobody(self, files, notes):
        file = (await _upload(files)).file
        notes.add(
            slug="n",
            content=f"![x]({file.url})",
            visibility=Visibility.PUBLIC,
            deleted=True,
        )
        with pytest.raises(FileNotFound):
            await self._read(files, notes, None, file.id)

    async def test_a_copy_the_caller_holds_is_not_read_again(self, files, notes):
        file = (await _upload(files)).file
        readable = await ReadFileUseCase(files, notes).execute(
            ReadFileCommand(ALICE, file.id, held=frozenset({file.sha256}))
        )
        assert readable.data is None

    async def test_but_only_once_it_is_theirs_to_read(self, files, notes):
        file = (await _upload(files)).file
        with pytest.raises(FileNotFound):
            await ReadFileUseCase(files, notes).execute(
                ReadFileCommand(BOB, file.id, held=frozenset({file.sha256}))
            )

    @pytest.mark.parametrize("file_id", ["nope", "../x", ""])
    async def test_an_id_that_is_no_id_is_not_there(self, files, notes, file_id):
        with pytest.raises(FileNotFound):
            await self._read(files, notes, ALICE, file_id)
