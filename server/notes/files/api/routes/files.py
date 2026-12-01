from typing import Annotated, Final

from fastapi import APIRouter, Depends, File, Request, UploadFile
from fastapi.responses import Response

from notes.auth.api.security import get_caller, get_viewer
from notes.files.api.dependencies import (
    get_read_file_use_case,
    get_upload_file_use_case,
)
from notes.files.api.schemas import UploadedFileResponse
from notes.files.models import MAX_FILE_BYTES
from notes.files.use_cases.read_file import ReadFileCommand, ReadFileUseCase
from notes.files.use_cases.upload_file import UploadFileCommand, UploadFileUseCase

router = APIRouter(prefix="/files", tags=["files"])

# A year: the bytes behind an id never change and an id is never reused.
# `public` only where a shared cache may hand the picture to anybody.
PUBLIC_CACHE: Final = "public, max-age=31536000, immutable"
PRIVATE_CACHE: Final = "private, max-age=31536000, immutable"

# Whatever the bytes are, they are shown as a picture and nothing else: no
# sniffing them into a page, nothing they could load or run if somebody
# opened one on its own, and never offered as a download.
FILE_HEADERS: Final = {
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "content-disposition": "inline",
}


@router.post("")
async def upload_file(
    file: Annotated[UploadFile, File()],
    caller: str = Depends(get_caller),
    upload: UploadFileUseCase = Depends(get_upload_file_use_case),
) -> UploadedFileResponse:
    """An image for a note, as multipart `file`: `{id, url, markdown, mime,
    size, width, height}`. A session or a personal API token. The bytes say
    what it is — PNG, JPEG, GIF, WebP or AVIF, at most 10 MB — whatever the
    upload calls it: 415 unsupported_image, 413 file_too_large. The same
    bytes again are the same file."""
    # One byte past the limit is enough to know it is over it.
    data = await file.read(MAX_FILE_BYTES + 1)
    uploaded = await upload.execute(
        UploadFileCommand(owner=caller, data=data, name=file.filename or "")
    )
    return UploadedFileResponse.from_domain(uploaded)


@router.get("/{file_id}")
async def read_file(
    file_id: str,
    request: Request,
    viewer: str | None = Depends(get_viewer),
    read: ReadFileUseCase = Depends(get_read_file_use_case),
) -> Response:
    """The image, for whoever may read a note that uses it, and for its
    uploader; 404 for anybody else, as for a file that is not there.
    `If-None-Match` with its ETag is 304."""
    readable = await read.execute(
        ReadFileCommand(
            viewer=viewer,
            file_id=file_id,
            held=_held(request.headers.get("if-none-match", "")),
        )
    )
    # Shared caches only for a picture anybody may see, and only on an
    # anonymous answer: a signed-in request may carry a renewed session's
    # Set-Cookie (SessionCookieWriter), which must never be cached for others.
    shared = readable.public and viewer is None
    headers = {
        **FILE_HEADERS,
        "etag": f'"{readable.file.sha256}"',
        "cache-control": PUBLIC_CACHE if shared else PRIVATE_CACHE,
    }
    if readable.data is None:
        return Response(status_code=304, headers=headers)
    return Response(readable.data, media_type=readable.file.mime, headers=headers)


def _held(if_none_match: str) -> frozenset[str]:
    """The hashes an If-None-Match names: its ETags, weak or strong, quotes
    off. A file's ETag is its sha256."""
    return frozenset(
        tag.strip().removeprefix("W/").strip('"')
        for tag in if_none_match.split(",")
        if tag.strip()
    )
