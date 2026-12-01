"""GET /api/export — the reader's notes as a zip of Markdown files."""

import io
import zipfile

import pytest

from tests.conftest import add_note, sign_in

pytestmark = pytest.mark.usefixtures("pool")

UKRAINIAN = "Чому? Бо так."


def unpack(content: bytes) -> dict[str, str]:
    archive = zipfile.ZipFile(io.BytesIO(content))
    return {name: archive.read(name).decode() for name in archive.namelist()}


class TestWhoMayExport:
    async def test_signed_in_only(self, client, pool):
        await add_note(pool, slug="public", visibility="PUBLIC")
        response = await client.get("/api/export")
        assert response.status_code == 401
        assert response.json()["statusMessage"] == "Unauthorized"

    async def test_only_what_the_reader_may_read(self, client, pool):
        me = await sign_in(client, "dev@example.com")
        await add_note(pool, slug="public", visibility="PUBLIC")
        await add_note(pool, slug="protected")
        await add_note(pool, slug="mine", owner=me["id"], visibility="PRIVATE")
        # Somebody else's PRIVATE notes are never the reader's: not one kept
        # to themselves, nor one they shared by link — a link opens one note.
        await add_note(pool, slug="theirs", owner="bob", visibility="PRIVATE")
        await add_note(
            pool,
            slug="theirs-shared",
            owner="bob",
            visibility="PRIVATE",
            is_shared=True,
        )
        await add_note(pool, slug="gone", is_deleted=True)

        response = await client.get("/api/export")

        assert response.status_code == 200
        assert sorted(unpack(response.content)) == [
            "mine.md",
            "protected.md",
            "public.md",
        ]


class TestTheArchive:
    async def test_folders_front_matter_and_versions(self, client, pool):
        await sign_in(client, "dev@example.com")
        await add_note(pool, slug="root", content="At the root.")
        response = await client.post(
            "/api/notes",
            json={
                "title": "Event: Sourcing",
                "folder": "Programming/Patterns",
                "description": "Facts, not state",
                "content": "## Why\n\nBecause.",
                "language": "en",
                "tags": ["ddd", "#Messaging"],
                "status": "ready",
            },
        )
        assert response.status_code == 200, response.text
        note = response.json()
        response = await client.put(
            f"/api/notes/{note['slug']}/translations/uk",
            json={"title": "Події", "content": UKRAINIAN},
        )
        assert response.status_code == 200, response.text
        translated = response.json()

        response = await client.get("/api/export")

        assert response.headers["content-type"] == "application/zip"
        assert response.headers["content-disposition"] == (
            "attachment; filename=\"notes.zip\"; filename*=UTF-8''notes.zip"
        )
        files = unpack(response.content)
        assert list(files) == [
            "root.md",
            "Programming/Patterns/event-sourcing.md",
            "Programming/Patterns/event-sourcing.uk.md",
        ]
        assert files["Programming/Patterns/event-sourcing.md"] == (
            "---\n"
            'title: "Event: Sourcing"\n'
            'description: "Facts, not state"\n'
            'folder: "Programming/Patterns"\n'
            'tags: ["ddd", "messaging"]\n'
            "status: ready\n"
            "language: en\n"
            f"created: {note['created_at']}\n"
            f"updated: {note['updated_at']}\n"
            "---\n"
            "\n"
            "## Why\n\nBecause.\n"
        )
        version = files["Programming/Patterns/event-sourcing.uk.md"]
        assert version.startswith(
            '---\ntitle: "Події"\nfolder: "Programming/Patterns"\n'
        )
        assert "language: uk\n" in version
        assert f"updated: {translated['updated_at']}\n" in version
        assert version.endswith("---\n\n" + UKRAINIAN + "\n")

    async def test_a_folder_and_what_is_below_it(self, client, pool):
        await sign_in(client, "dev@example.com")
        await add_note(pool, slug="a", folder="Programming")
        await add_note(pool, slug="b", folder="Programming/Rust")
        await add_note(pool, slug="c", folder="Programming2")
        await add_note(pool, slug="d")

        response = await client.get("/api/export", params={"folder": "Programming/"})

        assert response.status_code == 200
        assert list(unpack(response.content)) == [
            "Programming/a.md",
            "Programming/Rust/b.md",
        ]
        assert 'filename="Programming.zip"' in response.headers["content-disposition"]

        nested = await client.get("/api/export", params={"folder": "Programming/Rust"})
        assert list(unpack(nested.content)) == ["Rust/b.md"]

    async def test_a_folder_named_in_any_language(self, client, pool):
        await sign_in(client, "dev@example.com")
        await add_note(pool, slug="a", folder="Нотатки")
        response = await client.get("/api/export", params={"folder": "Нотатки"})
        assert response.headers["content-disposition"] == (
            "attachment; filename=\"notes.zip\";"
            " filename*=UTF-8''%D0%9D%D0%BE%D1%82%D0%B0%D1%82%D0%BA%D0%B8.zip"
        )
        assert list(unpack(response.content)) == ["Нотатки/a.md"]

    async def test_nothing_there_is_an_empty_archive(self, client):
        await sign_in(client, "dev@example.com")
        response = await client.get("/api/export", params={"folder": "Nowhere"})
        assert (response.status_code, unpack(response.content)) == (200, {})

    async def test_a_folder_longer_than_one_can_be_is_refused(self, client):
        await sign_in(client, "dev@example.com")
        response = await client.get("/api/export", params={"folder": "x" * 501})
        assert response.status_code == 400
