"""A note's history over HTTP: the shapes the client reads, a restore, and
who may ask — only whoever may edit the note."""

import re
from typing import Any

import pytest

from tests.conftest import add_note, add_user, sign_in

pytestmark = pytest.mark.usefixtures("pool")

ISO = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$")

ROW_KEYS = [
    "id",
    "language",
    "original",
    "created_at",
    "author",
    "yours",
    "via",
    "token",
    "title",
    "size",
]


async def _edited(client: Any, pool: Any) -> None:
    """A note dev@ wrote, then saved over twice in the app."""
    await add_note(pool, slug="n", title="First", content="one\ntwo", folder="F")
    await sign_in(client, "dev@example.com")
    for title, content in (("Second", "one\n2"), ("Third", "1\n2")):
        response = await client.put(
            "/api/notes/n", json={"title": title, "content": content}
        )
        assert response.status_code == 200, response.text


class TestTheHistory:
    async def test_newest_first_in_its_shape(self, client, pool):
        await _edited(client, pool)
        response = await client.get("/api/notes/n/revisions")
        assert response.status_code == 200
        rows = response.json()
        assert [row["title"] for row in rows] == ["Second", "First"]
        newest = rows[0]
        assert list(newest) == ROW_KEYS
        assert ISO.match(newest["created_at"])
        assert (newest["language"], newest["original"], newest["size"]) == (
            "en",
            True,
            len("one\n2"),
        )
        assert (newest["yours"], newest["via"], newest["token"]) == (
            True,
            "web",
            None,
        )
        assert newest["author"] == "Dev"  # the name the account goes by

    async def test_one_in_full(self, client, pool):
        await _edited(client, pool)
        oldest = (await client.get("/api/notes/n/revisions")).json()[-1]
        response = await client.get(f"/api/notes/n/revisions/{oldest['id']}")
        assert response.status_code == 200
        body = response.json()
        assert list(body) == [
            *ROW_KEYS,
            "description",
            "content",
            "folder",
            "tags",
            "status",
            "visibility",
            "is_shared",
        ]
        assert (body["content"], body["folder"], body["tags"]) == (
            "one\ntwo",
            "F",
            [],
        )
        assert (body["visibility"], body["is_shared"]) == ("PROTECTED", False)

    async def test_of_a_version_by_its_language(self, client, pool):
        await _edited(client, pool)
        for content in ("Текст", "Новий текст"):
            await client.put(
                "/api/notes/n/translations/uk",
                json={"title": "Нотатка", "content": content},
            )
        rows = (await client.get("/api/notes/n/revisions?lang=uk")).json()
        assert [(r["language"], r["original"], r["size"]) for r in rows] == [
            ("uk", False, 5)
        ]
        # The note's own language is the note as written; the cookie is not
        # asked: a history is a version's, not a preference.
        client.cookies.set("locale", "uk")
        own = (await client.get("/api/notes/n/revisions?lang=en")).json()
        assert [r["title"] for r in own] == ["Second", "First"]
        assert (await client.get("/api/notes/n/revisions")).json() == own
        bad = await client.get("/api/notes/n/revisions?lang=de")
        assert bad.status_code == 400

    async def test_another_editors_change_is_not_yours(self, client, pool, make_client):
        await add_user(pool, "alice", "alice@example.com")
        await _edited(client, pool)
        alice = await make_client()
        await sign_in(alice, "alice@example.com")
        rows = (await alice.get("/api/notes/n/revisions")).json()
        assert {(r["yours"], r["author"]) for r in rows} == {(False, "Dev")}


class TestRestoring:
    async def test_puts_it_back_and_keeps_what_it_replaced(self, client, pool):
        await _edited(client, pool)
        oldest = (await client.get("/api/notes/n/revisions")).json()[-1]

        response = await client.post(f"/api/notes/n/revisions/{oldest['id']}/restore")

        assert response.status_code == 200
        note = response.json()
        assert (note["title"], note["content"], note["slug"]) == (
            "First",
            "one\ntwo",
            "n",
        )
        rows = (await client.get("/api/notes/n/revisions")).json()
        # The restore is a change like any other: undoable.
        assert [r["title"] for r in rows] == ["Third", "Second", "First"]

    async def test_leaves_who_may_read_it_alone(self, client, pool):
        await sign_in(client, "dev@example.com")
        created = (
            await client.post(
                "/api/notes", json={"title": "Plan", "visibility": "PUBLIC"}
            )
        ).json()
        key = created["slug"]
        await client.put(f"/api/notes/{key}", json={"content": "secret"})
        await client.put(f"/api/notes/{key}", json={"visibility": "PRIVATE"})
        public = (await client.get(f"/api/notes/{key}/revisions")).json()[-1]
        restore = f"/api/notes/{key}/revisions/{public['id']}/restore"
        response = await client.post(restore)
        assert (response.json()["content"], response.json()["visibility"]) == (
            "",
            "PRIVATE",
        )

    async def test_a_revision_of_another_note_is_404(self, client, pool):
        await _edited(client, pool)
        await add_note(pool, slug="other")
        first = (await client.get("/api/notes/n/revisions")).json()[0]
        for response in (
            await client.get(f"/api/notes/other/revisions/{first['id']}"),
            await client.post(f"/api/notes/other/revisions/{first['id']}/restore"),
            await client.get("/api/notes/n/revisions/999999"),
        ):
            assert response.status_code == 404
            assert response.json()["code"] == "not_found"
        assert (await client.get("/api/notes/n/revisions/x")).status_code == 400


class TestWhoMayAsk:
    async def test_nobody_without_a_session(self, client, pool):
        await add_note(pool, slug="pub", visibility="PUBLIC")
        assert (await client.get("/api/notes/pub")).status_code == 200
        for response in (
            await client.get("/api/notes/pub/revisions"),
            await client.get("/api/notes/pub/revisions/1"),
            await client.post("/api/notes/pub/revisions/1/restore"),
        ):
            assert response.status_code == 401

    async def test_404_for_a_note_one_cannot_see(self, client, pool):
        await add_note(pool, slug="theirs", owner="bob", visibility="PRIVATE")
        await sign_in(client, "dev@example.com")
        for response in (
            await client.get("/api/notes/theirs/revisions"),
            await client.get("/api/notes/theirs/revisions/1"),
            await client.post("/api/notes/theirs/revisions/1/restore"),
        ):
            assert response.status_code == 404

    async def test_404_for_one_that_can_be_read_but_not_edited(
        self, client, pool, make_client
    ):
        # Bob's private note, shared by link: anybody with the URL reads it,
        # only Bob edits it — and only Bob sees what it used to say.
        await add_user(pool, "bob", "bob@example.com")
        await add_note(
            pool, slug="linked", owner="bob", visibility="PRIVATE", is_shared=True
        )
        bob = await make_client()
        await sign_in(bob, "bob@example.com")
        await bob.put("/api/notes/linked", json={"content": "taken out on purpose"})
        (kept,) = (await bob.get("/api/notes/linked/revisions")).json()

        await sign_in(client, "dev@example.com")
        assert (await client.get("/api/notes/linked")).status_code == 200
        assert (await client.put("/api/notes/linked", json={})).status_code == 404
        for response in (
            await client.get("/api/notes/linked/revisions"),
            await client.get(f"/api/notes/linked/revisions/{kept['id']}"),
            await client.post(f"/api/notes/linked/revisions/{kept['id']}/restore"),
        ):
            assert response.status_code == 404
