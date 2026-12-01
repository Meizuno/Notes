"""scripts/extract_images.py: the pictures pasted into notes as data: URIs,
moved out of the text into files — a dry run unless told otherwise, and safe
to run again."""

import base64
from collections.abc import AsyncIterator

import asyncpg
import extract_images
import pytest
from extract_images import describe, extract, find_images, rewrite

from notes.files.models import MAX_FILE_BYTES
from tests.conftest import add_note, sign_in
from tests.files import images

pytestmark = pytest.mark.usefixtures("pool")

ALICE, BOB = "alice-id", "bob-id"


def data_uri(data: bytes, declared: str = "image/png") -> str:
    return f"data:{declared};base64,{base64.b64encode(data).decode()}"


RED = images.png(4, 4, (255, 0, 0))
BLUE = images.png(5, 5, (0, 0, 255))


@pytest.fixture
async def connection(pool: asyncpg.Pool) -> AsyncIterator[asyncpg.Connection]:
    async with pool.acquire() as held:
        yield held


async def _content(pool: asyncpg.Pool, slug: str) -> str:
    content: str = await pool.fetchval(
        "SELECT content FROM notes WHERE slug = $1", slug
    )
    return content


class TestFindingThePictures:
    def test_outside_code_only(self):
        red, blue = data_uri(RED), data_uri(BLUE)
        content = (
            f"![image]({red})\n\n"
            f"```md\n![example]({blue})\n```\n\n"
            f"`{blue}` is how one looks.\n\n"
            f'<img src="{blue}" alt="raw">'
        )
        found = find_images(content)
        assert [content[f.start : f.end] for f in found] == [red, blue]
        assert [f.image.mime if f.image else None for f in found] == [
            "image/png",
            "image/png",
        ]

    def test_what_an_upload_would_refuse_stays_and_says_why(self):
        too_big = images.png() + b"\x00" * MAX_FILE_BYTES
        content = " ".join(
            [
                data_uri(images.SVG, "image/svg+xml"),
                data_uri(b"just text"),
                "data:image/png;base64,AAA",
                "data:image/png;base64,***",  # no URI at all
                data_uri(too_big),
            ]
        )
        assert [f.left for f in find_images(content)] == [
            "not a PNG, JPEG, GIF, WebP or AVIF",
            "not a PNG, JPEG, GIF, WebP or AVIF",
            "not base64",
            "larger than 10 MB",
        ]

    def test_the_declared_type_is_not_believed(self):
        (found,) = find_images(f"![x]({data_uri(images.gif(2, 2), 'image/png')})")
        assert found.image is not None
        assert found.image.mime == "image/gif"

    def test_rewriting_puts_each_path_where_its_uri_was(self):
        content = f"a ![x]({data_uri(RED)}) b ![y]({data_uri(BLUE)}) c"
        found = find_images(content)
        rewritten = rewrite(content, found, ["/one", "/two"])
        assert rewritten == "a ![x](/one) b ![y](/two) c"


class TestADryRun:
    async def test_reports_and_writes_nothing(self, connection, pool):
        content = f"Intro\n\n![image]({data_uri(RED)})"
        await add_note(pool, slug="pics", owner=ALICE, content=content)
        report = await extract(connection)
        (text,) = report.texts
        assert (text.label, text.images, text.stale) == ("pics", 1, False)
        assert text.before == len(content)
        assert text.after == len(content) - len(data_uri(RED)) + len(
            "/api/files/00000000-0000-0000-0000-000000000000"
        )
        assert (report.new_files, report.known_files) == (1, 0)
        assert await _content(pool, "pics") == content
        assert await pool.fetchval("SELECT count(*) FROM files") == 0
        assert "would move 1 image(s)" in describe(text, apply=False)


class TestApplying:
    async def test_moves_each_picture_into_a_file_of_the_notes_owner(
        self, connection, pool
    ):
        await add_note(
            pool,
            slug="pics",
            owner=ALICE,
            content=f"![image]({data_uri(RED)})\n\nand ![image]({data_uri(BLUE)})",
        )
        report = await extract(connection, apply=True)
        assert (report.images, report.new_files) == (2, 2)
        rows = await pool.fetch(
            "SELECT id::text AS id, user_id, mime, width FROM files ORDER BY width"
        )
        assert [(r["user_id"], r["mime"], r["width"]) for r in rows] == [
            (ALICE, "image/png", 4),
            (ALICE, "image/png", 5),
        ]
        red, blue = (row["id"] for row in rows)
        assert await _content(pool, "pics") == (
            f"![image](/api/files/{red})\n\nand ![image](/api/files/{blue})"
        )

    async def test_versions_in_other_languages_too(self, connection, pool):
        note = await add_note(pool, slug="pics", owner=ALICE, content="No picture.")
        await pool.execute(
            "INSERT INTO note_translations (note_id, language, title, content,"
            " created_at, updated_at)"
            " VALUES ($1::uuid, 'uk', 'Фото', $2, now(), now())",
            note,
            f"![image]({data_uri(RED)})",
        )
        report = await extract(connection, apply=True)
        assert [text.label for text in report.texts] == ["pics (uk)"]
        file_id = await pool.fetchval("SELECT id::text FROM files")
        version = await pool.fetchval(
            "SELECT content FROM note_translations WHERE note_id = $1::uuid", note
        )
        assert version == f"![image](/api/files/{file_id})"

    async def test_one_file_for_one_picture_per_owner(self, connection, pool):
        await add_note(pool, slug="a", owner=ALICE, content=f"![i]({data_uri(RED)})")
        await add_note(pool, slug="b", owner=ALICE, content=f"![i]({data_uri(RED)})")
        await add_note(pool, slug="c", owner=BOB, content=f"![i]({data_uri(RED)})")
        report = await extract(connection, apply=True)
        assert (report.images, report.new_files, report.known_files) == (3, 2, 0)
        owners = await pool.fetch("SELECT user_id FROM files ORDER BY user_id")
        assert [row["user_id"] for row in owners] == [ALICE, BOB]
        assert await _content(pool, "a") == await _content(pool, "b")

    async def test_leaves_the_notes_updated_at_and_the_rest_alone(
        self, connection, pool
    ):
        svg = data_uri(images.SVG, "image/svg+xml")
        content = f"![image]({data_uri(RED)}) ![logo]({svg}) `{data_uri(BLUE)}`"
        await add_note(pool, slug="pics", owner=ALICE, content=content)
        await add_note(
            pool, slug="gone", owner=ALICE, content=f"![i]({data_uri(BLUE)})",
            is_deleted=True,
        )  # fmt: skip
        before = await pool.fetchval("SELECT updated_at FROM notes WHERE slug = 'pics'")
        report = await extract(connection, apply=True)
        (text,) = report.texts
        assert text.left == ["not a PNG, JPEG, GIF, WebP or AVIF"]
        after = await _content(pool, "pics")
        assert svg in after
        assert data_uri(BLUE) in after
        assert data_uri(RED) not in after
        assert await pool.fetchval(
            "SELECT updated_at FROM notes WHERE slug = 'pics'"
        ) == before
        assert data_uri(BLUE) in await _content(pool, "gone")

    async def test_running_it_again_finds_nothing_to_do(self, connection, pool):
        await add_note(pool, slug="pics", owner=ALICE, content=f"![i]({data_uri(RED)})")
        await extract(connection, apply=True)
        moved = await _content(pool, "pics")
        again = await extract(connection, apply=True)
        assert again.texts == []
        assert await _content(pool, "pics") == moved
        assert await pool.fetchval("SELECT count(*) FROM files") == 1

    async def test_a_picture_already_uploaded_is_that_file(self, connection, pool):
        await pool.execute(
            "INSERT INTO files (user_id, mime, size, sha256, data)"
            " VALUES ($1, 'image/png', $2, encode(sha256($3), 'hex'), $3)",
            ALICE,
            len(RED),
            RED,
        )
        await add_note(pool, slug="pics", owner=ALICE, content=f"![i]({data_uri(RED)})")
        report = await extract(connection, apply=True)
        assert (report.new_files, report.known_files) == (0, 1)
        assert await pool.fetchval("SELECT count(*) FROM files") == 1

    async def test_a_text_changed_meanwhile_is_left_for_the_next_run(
        self, connection, pool, monkeypatch
    ):
        await add_note(pool, slug="pics", owner=ALICE, content=f"![i]({data_uri(RED)})")
        read = extract_images._read

        async def outdated(connection, note_id, language):
            # What the script read a moment before somebody saved the note.
            content = await read(connection, note_id, language)
            assert content is not None
            return content + " (an older copy)"

        monkeypatch.setattr(extract_images, "_read", outdated)
        report = await extract(connection, apply=True)
        assert [text.stale for text in report.texts] == [True]
        assert report.saved == 0
        assert await pool.fetchval("SELECT count(*) FROM files") == 0
        assert data_uri(RED) in await _content(pool, "pics")

    async def test_the_owner_reads_the_picture_where_the_note_was_readable(
        self, connection, pool, client
    ):
        user = await sign_in(client, "alice@example.com")
        await add_note(
            pool, slug="pics", owner=user["id"], visibility="PRIVATE",
            content=f"![image]({data_uri(RED)})",
        )  # fmt: skip
        await extract(connection, apply=True)
        note = (await client.get("/api/notes/pics")).json()
        url = note["content"].removeprefix("![image](").removesuffix(")")
        response = await client.get(url)
        assert (response.status_code, response.content) == (200, RED)
