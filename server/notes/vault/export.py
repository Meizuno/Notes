"""The vault as Markdown files: what a note's file says at its top, where it
goes in a zip, and the zip itself, written as it is read.

- A note is `<folder>/<slug>.md`, its folders as directories, and each of
  its versions in another language is `<slug>.<lang>.md` beside it.
- Exported from a folder, the paths start at that folder: "Programming/Rust"
  gives `Rust/…`, the folder as the reader would unpack it.
- Every file starts with YAML front matter — title, description when there
  is one, folder, tags, status, language, created, updated — then the note's
  text as it is stored.

The client downloads one note the same way (client/src/lib/export.ts); keep
the two in step.

The zip is the stdlib's, written into a sink that is not seekable, so
zipfile puts each file's sizes after its data rather than going back for
them, and every finished part can be handed on as soon as it is written.
The notes are read whole (the repository's `every_version`); the archive
never is.
"""

import io
import re
import zipfile
from collections.abc import Buffer, Iterable, Iterator
from datetime import datetime
from typing import Final

from notes.shared.text import iso
from notes.vault.models import Note

# What may not stand as itself in a YAML double-quoted scalar: the quote and
# the backslash, and what a reader would take for a line break or a
# byte-order mark, or not print. The common ones by YAML's own escapes, the
# rest by code point.
_ESCAPED: Final = re.compile(r'[\\"\x00-\x1f\x7f-\x9f\u2028\u2029\ufeff]')
_ESCAPES: Final = {"\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t"}
# What a file or directory may not be called on one system or another.
_UNSAFE_NAME: Final = re.compile(r'[\x00-\x1f\x7f<>:"/\\|?*]')
# The earliest moment a zip can date a file at.
_ZIP_EPOCH: Final = datetime(1980, 1, 1)


def _quoted(text: str) -> str:
    """A YAML double-quoted scalar. Always quoted, so whatever a title says —
    a colon, a leading `#` or `-`, "yes", a number — it is read back as the
    text it is."""

    def escape(match: re.Match[str]) -> str:
        char = match[0]
        return _ESCAPES.get(char) or f"\\u{ord(char):04x}"

    return '"' + _ESCAPED.sub(escape, text) + '"'


def front_matter(note: Note) -> str:
    """The YAML block a note's file starts with, for the version it is."""
    lines = ["---", f"title: {_quoted(note.title)}"]
    if note.description:
        lines.append(f"description: {_quoted(note.description)}")
    lines += [
        f"folder: {_quoted(note.folder) if note.folder else 'null'}",
        f"tags: [{', '.join(_quoted(tag) for tag in note.tags)}]",
        # A status and a language are words of a fixed few, none of which
        # YAML reads as anything but text.
        f"status: {note.status or 'null'}",
        f"language: {note.language}",
        f"created: {iso(note.created_at)}",
        f"updated: {iso(note.updated_at)}",
        "---",
    ]
    return "\n".join(lines) + "\n"


def as_markdown(note: Note) -> str:
    """The whole file: the front matter, a blank line, the text."""
    text = note.content
    if text and not text.endswith("\n"):
        text += "\n"
    return f"{front_matter(note)}\n{text}"


def _name(part: str) -> str | None:
    """A folder's name, or a slug, as a file may be called anywhere; None
    for one that would name no place of its own (empty, `.`, `..`)."""
    name = _UNSAFE_NAME.sub("_", part).strip().rstrip(". ")
    return name or None


def entry_path(note: Note, base: str = "") -> str:
    """Where a version of a note goes in the zip. `base` is the folder the
    export was asked for: its own name is the archive's top directory."""
    parts = [part for part in (note.folder or "").split("/") if part]
    within = [part for part in base.split("/") if part]
    if within and parts[: len(within)] == within:
        parts = parts[len(within) - 1 :]
    directories = [name for name in map(_name, parts) if name]
    slug = _name(note.slug) or note.id
    own = note.language == note.original_language
    file = f"{slug}.md" if own else f"{slug}.{note.language}.md"
    return "/".join([*directories, file])


def archive_name(folder: str = "") -> str:
    """What the download is called: the folder's own name, or the vault's."""
    leaf = [part for part in folder.split("/") if part]
    name = _name(leaf[-1]) if leaf else None
    return f"{name}.zip" if name else "notes.zip"


class _Sink(io.RawIOBase):
    """Where zipfile writes: it keeps what it is given until it is taken.
    It cannot seek or tell, which is what makes zipfile write each file's
    sizes after its data instead of going back to its header for them."""

    def __init__(self) -> None:
        super().__init__()
        self._parts: list[bytes] = []

    def writable(self) -> bool:
        return True

    def write(self, data: Buffer, /) -> int:
        chunk = bytes(data)
        self._parts.append(chunk)
        return len(chunk)

    def take(self) -> bytes:
        taken = b"".join(self._parts)
        self._parts.clear()
        return taken


def _zip_time(moment: datetime) -> tuple[int, int, int, int, int, int]:
    moment = max(moment.replace(tzinfo=None), _ZIP_EPOCH)
    return (
        moment.year,
        moment.month,
        moment.day,
        moment.hour,
        moment.minute,
        moment.second,
    )


def zip_chunks(notes: Iterable[Note], base: str = "") -> Iterator[bytes]:
    """The notes as a zip of Markdown files, in parts as they are written:
    one per file, then the archive's directory. Each file is dated as its
    version was last changed."""
    sink = _Sink()
    taken: set[str] = set()
    with zipfile.ZipFile(sink, mode="w", compression=zipfile.ZIP_DEFLATED) as archive:
        for note in notes:
            path = entry_path(note, base)
            # Two folders whose names differ only in characters a file may
            # not hold ("a:b", "a_b") would put two files on one path.
            if path in taken:
                path = f"{path.removesuffix('.md')}-{note.id[:8]}.md"
            taken.add(path)
            entry = zipfile.ZipInfo(path, date_time=_zip_time(note.updated_at))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o644 << 16
            archive.writestr(entry, as_markdown(note).encode())
            yield sink.take()
    yield sink.take()
