from pydantic import BaseModel

from notes.files.use_cases.upload_file import UploadedFile


class UploadedFileResponse(BaseModel):
    """POST /api/files: the file, where it is, and the Markdown that shows
    it — `url` and `markdown` root-absolute, the same wherever the app is
    served from."""

    id: str
    url: str
    markdown: str
    mime: str
    size: int
    width: int | None
    height: int | None

    @classmethod
    def from_domain(cls, uploaded: UploadedFile) -> "UploadedFileResponse":
        file = uploaded.file
        return cls(
            id=file.id,
            url=file.url,
            markdown=uploaded.markdown,
            mime=file.mime,
            size=file.size,
            width=file.width,
            height=file.height,
        )
