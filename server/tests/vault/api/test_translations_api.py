"""Note versions over HTTP: which one a reader gets, and how they are written."""

import pytest

from tests.conftest import add_note, sign_in

pytestmark = pytest.mark.usefixtures("pool")

UKRAINIAN = {"title": "Привіт", "content": "Текст", "description": "Опис"}


async def _translated(client, pool) -> None:
    await add_note(
        pool, slug="hello", title="Hello", content="Text", visibility="PUBLIC"
    )
    await sign_in(client, "dev@example.com")
    response = await client.put("/api/notes/hello/translations/uk", json=UKRAINIAN)
    assert response.status_code == 200, response.text


class TestWhichVersion:
    async def test_the_interfaces_language_from_its_cookie(self, client, pool):
        await _translated(client, pool)
        client.cookies.set("locale", "uk")
        body = (await client.get("/api/notes/hello")).json()
        assert (body["title"], body["language"]) == ("Привіт", "uk")
        assert (body["original_language"], body["languages"]) == ("en", ["en", "uk"])

    async def test_the_address_wins_over_the_cookie(self, client, pool):
        await _translated(client, pool)
        client.cookies.set("locale", "uk")
        body = (await client.get("/api/notes/hello", params={"lang": "en"})).json()
        assert (body["title"], body["language"]) == ("Hello", "en")

    async def test_as_written_without_a_version_in_it(self, client, pool):
        await _translated(client, pool)
        client.cookies.set("locale", "cs")
        assert (await client.get("/api/notes/hello")).json()["title"] == "Hello"
        client.cookies.set("locale", "xx")  # no language a note can be in
        assert (await client.get("/api/notes/hello")).json()["title"] == "Hello"

    async def test_the_tree_and_the_list_in_it_too(self, client, pool):
        await _translated(client, pool)
        client.cookies.set("locale", "uk")
        tree = (await client.get("/api/notes/tree")).json()
        assert [n["title"] for n in tree] == ["Привіт"]
        listed = (await client.get("/api/notes")).text.splitlines()
        assert '"title":"Привіт"' in listed[1]


class TestWriting:
    async def test_needs_a_session(self, client, pool):
        await add_note(pool, slug="hello")
        response = await client.put("/api/notes/hello/translations/uk", json=UKRAINIAN)
        assert response.status_code == 401

    async def test_not_in_the_notes_own_language(self, client, pool):
        await add_note(pool, slug="hello")
        await sign_in(client, "dev@example.com")
        response = await client.put("/api/notes/hello/translations/en", json=UKRAINIAN)
        assert response.status_code == 409
        assert response.json()["code"] == "language_taken"

    async def test_only_a_language_a_note_can_be_in(self, client, pool):
        await add_note(pool, slug="hello")
        await sign_in(client, "dev@example.com")
        response = await client.put("/api/notes/hello/translations/de", json=UKRAINIAN)
        assert response.status_code == 400

    async def test_a_title_is_required(self, client, pool):
        await add_note(pool, slug="hello")
        await sign_in(client, "dev@example.com")
        response = await client.put(
            "/api/notes/hello/translations/uk", json={"title": "  "}
        )
        assert response.status_code == 400

    async def test_removing_it(self, client, pool):
        await _translated(client, pool)
        response = await client.delete("/api/notes/hello/translations/uk")
        assert response.json() == {"deleted": "uk"}
        again = await client.delete("/api/notes/hello/translations/uk")
        assert again.status_code == 404

    async def test_the_notes_own_language_is_set_and_guessed(self, client, pool):
        await sign_in(client, "dev@example.com")
        said = await client.post("/api/notes", json={"title": "Hi", "language": "cs"})
        assert said.json()["language"] == "cs"
        guessed = await client.post(
            "/api/notes", json={"title": "Нотатка", "content": "Текст українською"}
        )
        assert guessed.json()["original_language"] == "uk"
        moved = await client.put(
            f"/api/notes/{guessed.json()['slug']}", json={"language": "en"}
        )
        assert moved.json()["language"] == "en"
