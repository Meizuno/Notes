"""GET /api/notes/{key}/backlinks — the "Linked from" list under a note, as
the client reads it."""

import pytest

from tests.conftest import add_note, sign_in

pytestmark = pytest.mark.usefixtures("pool")


class TestTheList:
    async def test_shape_order_and_where_the_link_is(self, client, pool):
        await add_note(pool, slug="ddd", visibility="PUBLIC")
        beta = await add_note(
            pool,
            slug="b",
            title="Beta",
            folder="Reading/Books",
            visibility="PUBLIC",
            content="Intro.\n\nRead [the 🦄 book](/ddd#part) first.",
        )
        await add_note(
            pool,
            slug="a",
            title="alpha",
            visibility="PUBLIC",
            content="- 🦄 [it](/ddd)",
        )

        response = await client.get("/api/notes/ddd/backlinks")

        assert response.status_code == 200
        alpha, second = response.json()
        assert list(second) == ["id", "slug", "title", "folder", "context", "link"]
        assert second == {
            "id": beta,
            "slug": "b",
            "title": "Beta",
            "folder": "Reading/Books",
            "context": "Read the 🦄 book first.",
            # UTF-16 code units, as the client indexes a string: the unicorn
            # is two of them.
            "link": [5, 16],
        }
        assert (alpha["title"], alpha["context"], alpha["link"]) == (
            "alpha",
            "🦄 it",
            [3, 5],
        )

    async def test_none_is_an_empty_list(self, client, pool):
        await add_note(pool, slug="lonely", visibility="PUBLIC")
        response = await client.get("/api/notes/lonely/backlinks")
        assert (response.status_code, response.json()) == (200, [])

    async def test_titled_in_the_readers_language(self, client, pool):
        await add_note(pool, slug="ddd", visibility="PUBLIC")
        await add_note(pool, slug="a", title="Alpha", content="[DDD](/ddd)")
        await sign_in(client, "dev@example.com")
        response = await client.put(
            "/api/notes/a/translations/uk",
            json={"title": "Альфа", "content": "Див. [DDD](/ddd)"},
        )
        assert response.status_code == 200, response.text

        client.cookies.set("locale", "uk")
        (shown,) = (await client.get("/api/notes/ddd/backlinks")).json()
        assert (shown["title"], shown["context"]) == ("Альфа", "Див. DDD")
        (asked,) = (
            await client.get("/api/notes/ddd/backlinks", params={"lang": "en"})
        ).json()
        assert (asked["title"], asked["context"]) == ("Alpha", "DDD")


class TestWhoMayAsk:
    async def test_the_note_must_be_readable_as_get_reads_it(self, client, pool):
        await add_note(pool, slug="protected", content="[x](/public)")
        await add_note(pool, slug="public", visibility="PUBLIC")
        await add_note(
            pool, slug="shared", owner="bob", visibility="PRIVATE", is_shared=True
        )
        await add_note(
            pool, slug="pub-link", visibility="PUBLIC", content="[x](/shared)"
        )

        hidden = await client.get("/api/notes/protected/backlinks")
        assert hidden.status_code == 404
        assert hidden.json()["statusMessage"] == "Note not found"
        assert (await client.get("/api/notes/missing/backlinks")).status_code == 404
        # Shared by link: its list is as readable as it is.
        shared = (await client.get("/api/notes/shared/backlinks")).json()
        assert [b["slug"] for b in shared] == ["pub-link"]
        # Anonymous readers see PUBLIC notes only, among the ones that link.
        assert (await client.get("/api/notes/public/backlinks")).json() == []

        await sign_in(client, "dev@example.com")
        signed_in = (await client.get("/api/notes/public/backlinks")).json()
        assert [b["slug"] for b in signed_in] == ["protected"]

    async def test_by_the_notes_id_too(self, client, pool):
        note_id = await add_note(pool, slug="ddd", visibility="PUBLIC")
        await add_note(pool, slug="a", visibility="PUBLIC", content="[x](/ddd)")
        response = await client.get(f"/api/notes/{note_id}/backlinks")
        assert [b["slug"] for b in response.json()] == ["a"]
