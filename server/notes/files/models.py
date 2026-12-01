"""An image in a note: which bytes are accepted, and how a note points at one.

A note refers to an image by a root-absolute path, `/api/files/<id>`, so the
text stays the same wherever the app is served from: the client puts its base
in front (lib/prose.ts), and the pre-render for crawlers the site's origin
(shared/api/seo.py). Migration 000008's `note_file_ids` reads the same path
out of a text in SQL; `referenced_files` below is that rule in Python.
"""

import hashlib
import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final

from notes.files.exceptions import FileTooLarge, UnsupportedImage

# The largest image one upload may be. A screenshot is well under it; a
# photo straight off a phone may not be, and is better made smaller first.
MAX_FILE_BYTES: Final = 10 * 1024 * 1024

# How long an upload no live note uses is kept before the sweep removes it:
# long enough for an editor left open over a weekend to still save it.
ORPHAN_GRACE: Final = timedelta(days=7)

# Where a file is served, and so how a note's text names one.
FILES_PATH: Final = "/api/files/"

# What the magic bytes may say, in the order they are tested. The names are
# the ones migration 000008's check constraint allows.
PNG: Final = "image/png"
JPEG: Final = "image/jpeg"
GIF: Final = "image/gif"
WEBP: Final = "image/webp"
AVIF: Final = "image/avif"
IMAGE_TYPES: Final = (PNG, JPEG, GIF, WEBP, AVIF)

_HEX: Final = "[0-9a-fA-F]"
_ID: Final = rf"{_HEX}{{8}}-{_HEX}{{4}}-{_HEX}{{4}}-{_HEX}{{4}}-{_HEX}{{12}}"
_FILE_ID: Final = re.compile(rf"^{_ID}$")
# The SQL function's pattern, character for character.
FILE_REFERENCE: Final = re.compile(rf"/api/files/({_ID})")

ALT_MAX: Final = 100


@dataclass(frozen=True)
class Image:
    """Bytes that passed: an accepted type, by their magic bytes, within the
    size limit — with what is cheap to know about them."""

    data: bytes
    mime: str
    sha256: str
    width: int | None = None
    height: int | None = None

    @property
    def size(self) -> int:
        return len(self.data)


@dataclass(kw_only=True)
class StoredFile:
    """An uploaded image as it is kept, without its bytes, which are read
    only once somebody is known to be allowed them."""

    id: str
    user_id: str
    mime: str
    size: int
    width: int | None
    height: int | None
    sha256: str
    created_at: datetime

    @property
    def url(self) -> str:
        return file_url(self.id)

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, StoredFile):
            return NotImplemented
        return self.id == other.id

    def __hash__(self) -> int:
        return hash(self.id)


def file_url(file_id: str) -> str:
    """The path a note uses for a file: root-absolute and base-free."""
    return f"{FILES_PATH}{file_id}"


def is_file_id(raw: str) -> bool:
    return bool(_FILE_ID.match(raw))


def referenced_files(content: str) -> set[str]:
    """The ids of the files a text uses, lower case — what migration 000008's
    `note_file_ids` indexes for it. Anywhere in the text, code included."""
    return {match.lower() for match in FILE_REFERENCE.findall(content)}


# ── Accepting bytes ──────────────────────────────────────────────────────────


def sniff(data: bytes) -> str | None:
    """The image type the bytes themselves say, or None for anything else.

    What an upload says it is — its name, its Content-Type — is never asked:
    a browser shows a picture by what it is, and a file served as one must
    be one. SVG is not on the list: it is a document that can run script.
    """
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return PNG
    if data.startswith(b"\xff\xd8\xff"):
        return JPEG
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return GIF
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return WEBP
    if data[4:8] == b"ftyp" and _is_avif(data):
        return AVIF
    return None


def _is_avif(data: bytes) -> bool:
    # The ftyp box: its size, "ftyp", the major brand, a version, then the
    # compatible brands to its end. AVIF is a brand among them.
    size = int.from_bytes(data[:4], "big")
    end = min(size, len(data), 256)
    brands = [data[8:12]] + [data[i : i + 4] for i in range(16, end - 3, 4)]
    return b"avif" in brands or b"avis" in brands


def dimensions(data: bytes, mime: str) -> tuple[int, int] | None:
    """Width and height from the header, where that is a few bytes' reading;
    None when the header is not one this understands. Nothing is decoded."""
    try:
        size = _READERS[mime](data)
    except (IndexError, ValueError):
        return None
    if size is None or size[0] <= 0 or size[1] <= 0:
        return None
    return size


def _png(data: bytes) -> tuple[int, int] | None:
    if data[12:16] != b"IHDR":
        return None
    return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")


def _gif(data: bytes) -> tuple[int, int] | None:
    return int.from_bytes(data[6:8], "little"), int.from_bytes(data[8:10], "little")


# The start-of-frame markers, which carry the size: C0 to CF, less C4 (Huffman
# tables), C8 (reserved) and CC (arithmetic coding conditions).
_JPEG_FRAMES: Final = frozenset(range(0xC0, 0xD0)) - {0xC4, 0xC8, 0xCC}
# Markers without a length after them.
_JPEG_BARE: Final = frozenset({0x01, *range(0xD0, 0xD9)})


def _jpeg(data: bytes) -> tuple[int, int] | None:
    position = 2
    while position + 9 < len(data):
        if data[position] != 0xFF:
            return None
        marker = data[position + 1]
        if marker == 0xFF:  # fill byte
            position += 1
            continue
        if marker in _JPEG_FRAMES:
            height = int.from_bytes(data[position + 5 : position + 7], "big")
            width = int.from_bytes(data[position + 7 : position + 9], "big")
            return width, height
        if marker in _JPEG_BARE:
            position += 2
            continue
        position += 2 + int.from_bytes(data[position + 2 : position + 4], "big")
    return None


def _webp(data: bytes) -> tuple[int, int] | None:
    chunk = data[12:16]
    if chunk == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
        width = int.from_bytes(data[26:28], "little") & 0x3FFF
        height = int.from_bytes(data[28:30], "little") & 0x3FFF
        return width, height
    if chunk == b"VP8L" and data[20] == 0x2F:
        bits = int.from_bytes(data[21:25], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if chunk == b"VP8X":
        width = int.from_bytes(data[24:27], "little") + 1
        height = int.from_bytes(data[27:30], "little") + 1
        return width, height
    return None


def _avif(data: bytes) -> tuple[int, int] | None:
    # The image's spatial extent, `ispe`: a box of version and flags, then
    # width and height. The first one is the primary image's in what
    # encoders write; anything stranger is left without a size.
    at = data.find(b"ispe", 0, 4096)
    if at < 4:
        return None
    return (
        int.from_bytes(data[at + 8 : at + 12], "big"),
        int.from_bytes(data[at + 12 : at + 16], "big"),
    )


_READERS: Final = {PNG: _png, JPEG: _jpeg, GIF: _gif, WEBP: _webp, AVIF: _avif}


def image_from(data: bytes) -> Image:
    """The bytes as an image this app keeps, or the refusal that says why
    not: too large, or not a picture of an accepted type."""
    if len(data) > MAX_FILE_BYTES:
        raise FileTooLarge(
            f"An image may be at most {MAX_FILE_BYTES // (1024 * 1024)} MB"
        )
    mime = sniff(data)
    if mime is None:
        raise UnsupportedImage(
            "Only PNG, JPEG, GIF, WebP and AVIF images can be uploaded"
        )
    size = dimensions(data, mime)
    return Image(
        data=data,
        mime=mime,
        sha256=hashlib.sha256(data).hexdigest(),
        width=size[0] if size else None,
        height=size[1] if size else None,
    )


# ── Writing one into a note ──────────────────────────────────────────────────

_EXTENSION: Final = re.compile(r"\.[A-Za-z0-9]{1,5}$")


def alt_text(name: str) -> str:
    """An image's alt text from the name it was uploaded under: the name
    without its folder or extension, on one line, with the brackets that
    would end Markdown's alt text escaped. "image" when nothing is left —
    what a pasted screenshot was always called."""
    base = re.split(r"[\\/]", name)[-1]
    words = " ".join(_EXTENSION.sub("", base).split())[:ALT_MAX].strip()
    if not words:
        return "image"
    return re.sub(r"([\\\[\]])", r"\\\1", words)


def image_markdown(alt: str, url: str) -> str:
    return f"![{alt}]({url})"
