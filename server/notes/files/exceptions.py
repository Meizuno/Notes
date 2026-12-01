from notes.shared.exceptions import ApplicationError, NotFound


class FileNotFound(NotFound):
    """A file that does not exist, or that no note the caller may read uses.

    One answer for both, as for a note: a PRIVATE note's picture must not
    say it is there."""

    status_message = "File not found"

    def __init__(self) -> None:
        super().__init__("File not found")


class FileTooLarge(ApplicationError):
    code = "file_too_large"
    status = 413
    status_message = "Payload Too Large"


class UnsupportedImage(ApplicationError):
    """Bytes that are not a PNG, JPEG, GIF, WebP or AVIF image, whatever the
    upload called them. SVG is refused too: it is a document that can carry
    script, not a picture."""

    code = "unsupported_image"
    status = 415
    status_message = "Unsupported Media Type"
