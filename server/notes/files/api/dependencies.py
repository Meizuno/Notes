import asyncpg
from fastapi import Depends

from notes.files.ports import FileRepository
from notes.files.repositories import SqlFileRepository
from notes.files.use_cases.read_file import ReadFileUseCase
from notes.files.use_cases.upload_file import UploadFileUseCase
from notes.shared.api.dependencies import get_connection
from notes.vault.api.dependencies import get_note_repo
from notes.vault.ports import NoteRepository


async def get_file_repo(
    connection: asyncpg.Connection = Depends(get_connection),
) -> FileRepository:
    return SqlFileRepository(connection)


async def get_upload_file_use_case(
    files: FileRepository = Depends(get_file_repo),
) -> UploadFileUseCase:
    return UploadFileUseCase(files)


async def get_read_file_use_case(
    files: FileRepository = Depends(get_file_repo),
    notes: NoteRepository = Depends(get_note_repo),
) -> ReadFileUseCase:
    return ReadFileUseCase(files, notes)
