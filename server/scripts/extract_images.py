"""Move the pictures pasted into notes as data: URIs out of their text.

Before uploads (migration 000008), a picture pasted into the editor stayed in
the note as `![image](data:image/png;base64,…)`: a megabyte of base64 in the
text, in every list and get response, in the editor, and in every MCP
get_note an agent paid tokens to read. This finds each such URI in a live
note's text and in its versions', stores the picture as a file of the note's
owner, and writes `/api/files/<id>` where the URI was.

    NOTES_DATABASE_URL=postgres://…/notes python scripts/extract_images.py
    NOTES_DATABASE_URL=postgres://…/notes python scripts/extract_images.py --apply

- A dry run unless `--apply`: it reads and reports, and writes nothing.
- Safe to run again. A text with no data: URI left is not touched, and a
  picture already stored for its owner is that file again, as an upload
  would be.
- Only what an upload accepts is moved: PNG, JPEG, GIF, WebP or AVIF by the
  bytes, at most 10 MB. Anything else — an SVG, a URI that is not base64 —
  stays and is reported. So does a data: URI shown as code: it is an
  example, not a picture.
- Soft-deleted notes are left alone; nobody can read them.
- A note's updated_at is left alone too. What it says has not changed, and
  lists ordered by last edit should not think every note with a picture was
  just written.
- Each text is rewritten in a transaction of its own, and only if nobody
  changed it in the meantime. One that was is reported; run it again.

It prints a line per text with pictures: how many, its size before and
after, and what was left; then the totals.
"""

import argparse
import asyncio
import base64
import binascii
import os
import re
import sys
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import asyncpg

from notes.files.exceptions import FileTooLarge, UnsupportedImage
from notes.files.models import Image, file_url, image_from
from notes.files.repositories import SqlFileRepository
from notes.shared.database import asyncpg_dsn
from notes.vault.links import without_code

# A picture's data: URI as the editor wrote one (FileReader.readAsDataURL):
# a declared image type, base64, no white space. The declared type is not
# believed: the bytes are sniffed, as an upload's are.
DATA_IMAGE: Final = re.compile(r"data:image/[A-Za-z0-9.+-]+;base64,([A-Za-z0-9+/]+=*)")

# What a dry run writes in a URI's place to measure the result: a file's
# path is always this long.
_SOME_FILE: Final = file_url("00000000-0000-0000-0000-000000000000")


@dataclass(frozen=True)
class Found:
    """A data: URI in a text, `text[start:end]`: the picture in it, or why it
    stays where it is."""

    start: int
    end: int
    image: Image | None
    left: str = ""


def find_images(content: str) -> list[Found]:
    """Every picture data: URI in the text outside code, in order."""
    # Code blanked with every offset kept, so a match there is a match here.
    readable = without_code(content)
    found: list[Found] = []
    for match in DATA_IMAGE.finditer(readable):
        start, end = match.span()
        try:
            data = base64.b64decode(match[1], validate=True)
        except (binascii.Error, ValueError):
            found.append(Found(start, end, None, "not base64"))
            continue
        try:
            found.append(Found(start, end, image_from(data)))
        except FileTooLarge:
            found.append(Found(start, end, None, "larger than 10 MB"))
        except UnsupportedImage:
            found.append(Found(start, end, None, "not a PNG, JPEG, GIF, WebP or AVIF"))
    return found


def rewrite(content: str, found: Sequence[Found], urls: Sequence[str]) -> str:
    """The text with each found URI replaced by its file's path."""
    pieces: list[str] = []
    last = 0
    for item, url in zip(found, urls, strict=True):
        pieces.append(content[last : item.start])
        pieces.append(url)
        last = item.end
    pieces.append(content[last:])
    return "".join(pieces)


@dataclass
class TextReport:
    """One text with pictures in it: a note's own, or a version of one."""

    slug: str
    language: str | None  # None for the note as written
    images: int
    before: int  # bytes, UTF-8
    after: int
    left: list[str] = field(default_factory=list)
    # Changed by somebody while this ran: not written, for the next run.
    stale: bool = False

    @property
    def label(self) -> str:
        return self.slug if self.language is None else f"{self.slug} ({self.language})"

    @property
    def saved(self) -> int:
        return 0 if self.stale else self.before - self.after


@dataclass
class Report:
    texts: list[TextReport] = field(default_factory=list)
    # Distinct pictures: stored new, and already a file of their owner's.
    new_files: int = 0
    known_files: int = 0

    @property
    def images(self) -> int:
        return sum(text.images for text in self.texts if not text.stale)

    @property
    def saved(self) -> int:
        return sum(text.saved for text in self.texts)

    @property
    def stale(self) -> list[TextReport]:
        return [text for text in self.texts if text.stale]


class _Changed(Exception):
    """Rolls a text's transaction back: it changed while this was reading."""


# The texts that may hold a pasted picture, without reading any of them in
# full: the live notes' own, then their versions'.
_CANDIDATES: Final = """
    SELECT n.id::text AS note_id, NULL::text AS language, n.slug, n.user_id
    FROM notes n
    WHERE n.is_deleted = false AND strpos(n.content, 'data:image/') > 0
    UNION ALL
    SELECT n.id::text, t.language, n.slug, n.user_id
    FROM note_translations t JOIN notes n ON n.id = t.note_id
    WHERE n.is_deleted = false AND strpos(t.content, 'data:image/') > 0
    ORDER BY slug, language NULLS FIRST
"""


async def extract(
    connection: asyncpg.Connection,
    *,
    apply: bool = False,
    progress: Callable[[TextReport], None] | None = None,
) -> Report:
    """Find, and with `apply` move, every pasted picture in the live notes."""
    report = Report()
    # Each owner's pictures met so far, by hash: a picture pasted into two
    # notes is one file, counted once.
    seen: set[tuple[str, str]] = set()
    for row in await connection.fetch(_CANDIDATES):
        text = await _extract_one(
            connection, row, apply=apply, seen=seen, report=report
        )
        if text is None:
            continue
        report.texts.append(text)
        if progress is not None:
            progress(text)
    return report


async def _extract_one(
    connection: asyncpg.Connection,
    row: asyncpg.Record,
    *,
    apply: bool,
    seen: set[tuple[str, str]],
    report: Report,
) -> TextReport | None:
    note_id, language, owner = row["note_id"], row["language"], row["user_id"]
    content = await _read(connection, note_id, language)
    if content is None:  # gone since the list was read
        return None
    found = find_images(content)
    if not found:
        return None
    pictures = [(item, item.image) for item in found if item.image is not None]
    text = TextReport(
        slug=row["slug"],
        language=language,
        images=len(pictures),
        before=len(content.encode()),
        after=len(content.encode()),
        left=[item.left for item in found if item.image is None],
    )
    if not pictures:
        return text

    # Which of the pictures are new files, and which their owner has already.
    met: dict[tuple[str, str], bool] = {}
    for _, image in pictures:
        key = (owner, image.sha256)
        if key not in seen and key not in met:
            met[key] = not await connection.fetchval(
                "SELECT EXISTS (SELECT 1 FROM files"
                " WHERE user_id = $1 AND sha256 = $2)",
                *key,
            )

    moved = [item for item, _ in pictures]
    if not apply:
        rewritten = rewrite(content, moved, [_SOME_FILE] * len(moved))
    else:
        try:
            async with connection.transaction():
                files = SqlFileRepository(connection)
                urls = [(await files.save(owner, image)).url for _, image in pictures]
                rewritten = rewrite(content, moved, urls)
                if not await _write(connection, note_id, language, content, rewritten):
                    raise _Changed
        except _Changed:
            text.stale = True
            return text
    seen.update(met)
    report.new_files += sum(met.values())
    report.known_files += len(met) - sum(met.values())
    text.after = len(rewritten.encode())
    return text


async def _read(
    connection: asyncpg.Connection, note_id: str, language: str | None
) -> str | None:
    if language is None:
        content: str | None = await connection.fetchval(
            "SELECT content FROM notes WHERE id = $1::uuid AND is_deleted = false",
            note_id,
        )
        return content
    version: str | None = await connection.fetchval(
        "SELECT content FROM note_translations WHERE note_id = $1::uuid"
        " AND language = $2",
        note_id,
        language,
    )
    return version


async def _write(
    connection: asyncpg.Connection,
    note_id: str,
    language: str | None,
    before: str,
    after: str,
) -> bool:
    """Writes the text only if it is still what was read. updated_at is
    left as it was: the note says what it said."""
    if language is None:
        written = await connection.fetchval(
            "UPDATE notes SET content = $3 WHERE id = $1::uuid AND content = $2"
            " RETURNING 1",
            note_id,
            before,
            after,
        )
    else:
        written = await connection.fetchval(
            "UPDATE note_translations SET content = $4"
            " WHERE note_id = $1::uuid AND language = $2 AND content = $3"
            " RETURNING 1",
            note_id,
            language,
            before,
            after,
        )
    return written is not None


def size(count: int) -> str:
    """Bytes as a person reads them: 812 B, 14.2 kB, 3.1 MB."""
    if count < 1000:
        return f"{count} B"
    if count < 1_000_000:
        return f"{count / 1000:.1f} kB"
    return f"{count / 1_000_000:.1f} MB"


def describe(text: TextReport, *, apply: bool) -> str:
    verb = "moved" if apply else "would move"
    line = (
        f"extract: {text.label}: {verb} {text.images} image(s),"
        f" {size(text.before)} → {size(text.after)}"
        f" (saves {size(text.before - text.after)})"
    )
    if text.left:
        line += f"; left {len(text.left)}: {', '.join(sorted(set(text.left)))}"
    if text.stale:
        line = f"extract: {text.label}: CHANGED while running, not written; run again"
    return line


async def _run(database_url: str, apply: bool) -> Report:
    connection = await asyncpg.connect(asyncpg_dsn(database_url))
    try:
        return await extract(
            connection,
            apply=apply,
            progress=lambda text: print(describe(text, apply=apply), flush=True),
        )
    finally:
        await connection.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").split("\n\n")[0])
    parser.add_argument(
        "--apply", action="store_true", help="write; without it, only report"
    )
    args = parser.parse_args()
    database_url = os.environ.get("NOTES_DATABASE_URL", "")
    if not database_url:
        raise SystemExit("extract: NOTES_DATABASE_URL is not set")

    report = asyncio.run(_run(database_url, args.apply))
    files = "stored" if args.apply else "would store"
    print(
        f"extract: {report.images} image(s) in {len(report.texts)} text(s);"
        f" {files} {report.new_files} new file(s), {report.known_files} already"
        f" there; {size(report.saved)} out of the notes' text"
        + ("" if args.apply else " (dry run: nothing written; --apply to write)")
    )
    if report.stale:
        print(f"extract: {len(report.stale)} text(s) changed while running: run again")


if __name__ == "__main__":
    main()
