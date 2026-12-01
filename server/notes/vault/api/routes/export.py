from typing import Annotated
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from notes.auth.api.security import get_user_id
from notes.shared.text import trim
from notes.vault.api.dependencies import get_export_notes_use_case
from notes.vault.export import archive_name, zip_chunks
from notes.vault.models import FOLDER_MAX
from notes.vault.use_cases.export_notes import ExportNotesCommand, ExportNotesUseCase

router = APIRouter(tags=["notes"])


def attachment(filename: str) -> str:
    """A download's Content-Disposition: the name in UTF-8 for the browsers
    that read it (RFC 6266), and a plain one for those that do not."""
    plain = filename if filename.isascii() else "notes.zip"
    return f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(filename)}"


@router.get("/export")
async def export_notes(
    folder: Annotated[str, Query(max_length=FOLDER_MAX)] = "",
    viewer: str = Depends(get_user_id),
    export: ExportNotesUseCase = Depends(get_export_notes_use_case),
) -> StreamingResponse:
    """The notes the caller may read as a zip of Markdown files — the
    folder's, `?folder=A/B` (and below), or the whole vault's. Each note is
    `<folders>/<slug>.md` with YAML front matter, each of its versions in
    another language `<slug>.<lang>.md` beside it (vault/export.py).
    Signed in only: 401 otherwise. The archive is written as it is sent."""
    folder = trim(folder)
    notes = await export.execute(ExportNotesCommand(viewer=viewer, folder=folder))
    return StreamingResponse(
        zip_chunks(notes, folder),
        media_type="application/zip",
        headers={
            "content-disposition": attachment(archive_name(folder)),
            "cache-control": "no-store",
        },
    )
