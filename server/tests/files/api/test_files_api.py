"""Images uploaded into notes, end to end: POST /api/files and GET
/api/files/{id} — the limits, the headers, who may read one, the notes that
lend it to them, and the sweep of what no note uses."""

import hashlib
from typing import Any

import asyncpg
import pytest
from httpx import AsyncClient

from notes.files.models import MAX_FILE_BYTES
from tests.conftest import AppFactory, add_note, sign_in
from tests.files import images

pytestmark = pytest.mark.usefixtures("pool")

ALICE, BOB = "alice@example.com", "bob@example.com"


async def _as(make_client: AppFactory, email: str | None) -> AsyncClient:
    """An app and a browser of its own, signed in as `email` (or nobody)."""
    client = await make_client()
    if email is not None:
        await sign_in(client, email)
    return client


async def _upload(
    client: AsyncClient,
    data: bytes | None = None,
    name: str = "shot.png",
    declared: str = "image/png",
) -> Any:
    return await client.post(
        "/api/files", files={"file": (name, data or images.png(), declared)}
    )


async def _uploaded(client: AsyncClient, data: bytes | None = None) -> dict[str, Any]:
    response = await _upload(client, data)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


async def _age(pool: asyncpg.Pool, file_id: str, days: int = 8) -> None:
    await pool.execute(
        "UPDATE files SET uploaded_at = now() - make_interval(days => $2)"
        " WHERE id = $1::uuid",
        file_id,
        days,
    )


async def _stored(pool: asyncpg.Pool) -> set[str]:
    return {row["id"] for row in await pool.fetch("SELECT id::text AS id FROM files")}


class TestUploading:
    async def test_needs_a_session(self, client, pool):
        response = await _upload(client)
        assert response.status_code == 401
        assert await _stored(pool) == set()

    async def test_answers_with_where_it_is_and_the_markdown_to_show_it(self, client):
        await sign_in(client, ALICE)
        body = await _uploaded(client)
        assert body == {
            "id": body["id"],
            "url": f"/api/files/{body['id']}",
            "markdown": f"![shot](/api/files/{body['id']})",
            "mime": "image/png",
            "size": len(images.png()),
            "width": 3,
            "height": 2,
        }

    async def test_an_api_token_may_upload(self, make_client):
        browser = await _as(make_client, ALICE)
        token = (await browser.post("/api/tokens", json={"name": "ai-chat"})).json()
        agent = await make_client()
        agent.headers["authorization"] = f"Bearer {token['token']}"
        response = await _upload(agent)
        assert response.status_code == 200, response.text
        # It is the token owner's: their browser reads it before any note.
        url = response.json()["url"]
        assert (await browser.get(url)).status_code == 200

    async def test_the_bytes_decide_never_the_name_or_the_declared_type(self, client):
        await sign_in(client, ALICE)
        response = await _upload(client, images.gif(4, 4), "notes.txt", "text/plain")
        assert response.json()["mime"] == "image/gif"
        for data in (images.SVG, b"<html><script>alert(1)</script></html>"):
            refused = await _upload(client, data, "cat.png", "image/png")
            assert refused.status_code == 415
            assert refused.json()["code"] == "unsupported_image"

    async def test_at_most_ten_megabytes(self, client, pool):
        await sign_in(client, ALICE)
        data = images.png() + b"\x00" * (MAX_FILE_BYTES + 1 - len(images.png()))
        response = await _upload(client, data)
        assert response.status_code == 413
        assert response.json()["code"] == "file_too_large"
        assert await _stored(pool) == set()

    async def test_the_same_picture_twice_is_one_file_per_owner(self, make_client):
        alice = await _as(make_client, ALICE)
        bob = await _as(make_client, BOB)
        first = await _uploaded(alice)
        assert (await _uploaded(alice))["id"] == first["id"]
        assert (await _uploaded(bob))["id"] != first["id"]

    async def test_without_a_file_it_is_a_validation_error(self, client):
        await sign_in(client, ALICE)
        response = await client.post("/api/files", data={"name": "x"})
        assert response.status_code == 400


class TestServing:
    async def test_as_a_picture_and_nothing_else(self, client):
        await sign_in(client, ALICE)
        file = await _uploaded(client)
        response = await client.get(file["url"])
        assert response.status_code == 200
        assert response.content == images.png()
        headers = response.headers
        assert headers["content-type"] == "image/png"
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["content-security-policy"] == "default-src 'none'; sandbox"
        assert headers["content-disposition"] == "inline"
        assert headers["etag"] == f'"{hashlib.sha256(images.png()).hexdigest()}"'
        # Nobody else may read it yet, so no shared cache may keep it.
        assert headers["cache-control"] == "private, max-age=31536000, immutable"

    async def test_a_copy_already_held_is_not_sent_again(self, client):
        await sign_in(client, ALICE)
        file = await _uploaded(client)
        etag = (await client.get(file["url"])).headers["etag"]
        again = await client.get(file["url"], headers={"if-none-match": f"W/{etag}"})
        assert again.status_code == 304
        assert again.content == b""
        assert again.headers["etag"] == etag

    async def test_a_public_notes_picture_may_be_kept_by_shared_caches(
        self, make_client, pool
    ):
        alice = await _as(make_client, ALICE)
        file = await _uploaded(alice)
        await add_note(
            pool, slug="pub", visibility="PUBLIC", content=f"![x]({file['url']})"
        )
        anonymous = await _as(make_client, None)
        seen = await anonymous.get(file["url"])
        assert seen.headers["cache-control"] == "public, max-age=31536000, immutable"
        # A signed-in answer may carry a renewed session's cookie: private.
        mine = await alice.get(file["url"])
        assert mine.headers["cache-control"] == "private, max-age=31536000, immutable"

    @pytest.mark.parametrize(
        "path",
        [
            "/api/files/0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c",
            "/api/files/not-an-id",
        ],
    )
    async def test_a_file_that_is_not_there_is_404(self, client, path):
        await sign_in(client, ALICE)
        response = await client.get(path)
        assert response.status_code == 404
        assert response.json()["code"] == "not_found"


class TestWhoMayRead:
    """The note decides: whoever may read a note that uses a file may read
    the file. The uploader may read it before any note does."""

    async def test_an_upload_no_note_uses_yet_is_its_uploaders_alone(
        self, make_client
    ):
        alice = await _as(make_client, ALICE)
        file = await _uploaded(alice)
        assert (await alice.get(file["url"])).status_code == 200
        for stranger in (await _as(make_client, BOB), await _as(make_client, None)):
            assert (await stranger.get(file["url"])).status_code == 404

    @pytest.mark.parametrize(
        ("visibility", "shared", "bob", "anonymous"),
        [
            ("PRIVATE", False, 404, 404),
            ("PRIVATE", True, 200, 200),
            ("PROTECTED", False, 200, 404),
            ("PUBLIC", True, 200, 200),
        ],
    )
    async def test_whoever_may_read_a_note_using_it(
        self, make_client, pool, visibility, shared, bob, anonymous
    ):
        alice = await _as(make_client, ALICE)
        owner = (await alice.get("/api/auth/me")).json()["user"]["id"]
        file = await _uploaded(alice)
        await add_note(
            pool,
            slug="n",
            owner=owner,
            visibility=visibility,
            is_shared=shared,
            content=f"Look:\n\n![x]({file['url']})",
        )
        url = file["url"]
        assert (await alice.get(url)).status_code == 200
        assert (await (await _as(make_client, BOB)).get(url)).status_code == bob
        assert (await (await _as(make_client, None)).get(url)).status_code == anonymous

    async def test_a_private_notes_picture_is_not_there_for_anybody_else(
        self, make_client, pool
    ):
        alice = await _as(make_client, ALICE)
        owner = (await alice.get("/api/auth/me")).json()["user"]["id"]
        file = await _uploaded(alice)
        await add_note(
            pool, slug="mine", owner=owner, visibility="PRIVATE",
            content=f"![x]({file['url']})",
        )  # fmt: skip
        anonymous = await _as(make_client, None)
        hidden = await anonymous.get(file["url"])
        missing = await anonymous.get("/api/files/0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c")
        assert hidden.status_code == missing.status_code == 404
        assert hidden.json()["message"] == missing.json()["message"]

    async def test_any_note_may_show_it_not_only_the_uploaders(
        self, make_client, pool
    ):
        file = await _uploaded(await _as(make_client, ALICE))
        await add_note(
            pool, slug="bobs", owner="bob-id", visibility="PUBLIC",
            content=f'<img src="https://notes.example.com{file["url"]}">',
        )  # fmt: skip
        anonymous = await _as(make_client, None)
        assert (await anonymous.get(file["url"])).status_code == 200


class TestTheNotesThatUseAFile:
    """Followed as notes are written — by an index Postgres keeps, so every
    way a note is written counts, and so does every version of it."""

    async def test_through_edits_of_the_note(self, make_client):
        alice = await _as(make_client, ALICE)
        bob = await _as(make_client, BOB)
        file = await _uploaded(alice)
        created = await alice.post(
            "/api/notes", json={"title": "Pics", "content": file["markdown"]}
        )
        slug = created.json()["slug"]
        assert (await bob.get(file["url"])).status_code == 200
        await alice.put(f"/api/notes/{slug}", json={"content": "No picture now."})
        assert (await bob.get(file["url"])).status_code == 404
        await alice.put(f"/api/notes/{slug}", json={"content": f"Back: {file['url']}"})
        assert (await bob.get(file["url"])).status_code == 200

    async def test_through_a_version_in_another_language(self, make_client):
        alice = await _as(make_client, ALICE)
        bob = await _as(make_client, BOB)
        file = await _uploaded(alice)
        created = await alice.post("/api/notes", json={"title": "Pics"})
        slug = created.json()["slug"]
        assert (await bob.get(file["url"])).status_code == 404
        version = {"title": "Фото", "content": file["markdown"]}
        saved = await alice.put(f"/api/notes/{slug}/translations/uk", json=version)
        assert saved.status_code == 200, saved.text
        assert (await bob.get(file["url"])).status_code == 200
        await alice.delete(f"/api/notes/{slug}/translations/uk")
        assert (await bob.get(file["url"])).status_code == 404

    async def test_a_deleted_note_lends_it_to_nobody(self, make_client):
        alice = await _as(make_client, ALICE)
        bob = await _as(make_client, BOB)
        file = await _uploaded(alice)
        created = await alice.post(
            "/api/notes", json={"title": "Pics", "content": file["markdown"]}
        )
        await alice.delete(f"/api/notes/{created.json()['slug']}")
        assert (await bob.get(file["url"])).status_code == 404
        assert (await alice.get(file["url"])).status_code == 200


class TestTheSweep:
    """An upload no live note uses, a week after it was last uploaded, is
    removed — at boot, and when its uploader uploads again."""

    async def test_at_boot(self, make_client, pool):
        alice = await _as(make_client, ALICE)
        owner = (await alice.get("/api/auth/me")).json()["user"]["id"]
        unused, used, versioned, deleted, fresh = [
            (await _uploaded(alice, images.png(n, 1)))["id"] for n in range(1, 6)
        ]
        for file_id in (unused, used, versioned, deleted, fresh):
            if file_id != fresh:
                await _age(pool, file_id)
        await add_note(pool, slug="a", owner=owner, content=f"/api/files/{used}")
        note = await add_note(pool, slug="b", owner=owner)
        await pool.execute(
            "INSERT INTO note_translations (note_id, language, title, content,"
            " created_at, updated_at) VALUES ($1::uuid, 'uk', 'B', $2, now(), now())",
            note,
            f"![x](/api/files/{versioned})",
        )
        await add_note(
            pool, slug="c", owner=owner, is_deleted=True,
            content=f"/api/files/{deleted}",
        )  # fmt: skip

        await make_client()  # a restart

        assert await _stored(pool) == {used, versioned, fresh}

    async def test_a_state_in_a_notes_history_keeps_its_pictures(
        self, make_client, pool
    ):
        # Taken out of the text, but a restore of the state before would
        # bring the link back: the file must still be there to answer it.
        alice = await _as(make_client, ALICE)
        file = await _uploaded(alice)
        created = await alice.post(
            "/api/notes", json={"title": "Pics", "content": file["markdown"]}
        )
        slug = created.json()["slug"]
        saved = await alice.put(
            f"/api/notes/{slug}", json={"content": "No picture now."}
        )
        assert saved.status_code == 200, saved.text
        await _age(pool, file["id"])

        await make_client()  # a restart

        assert await _stored(pool) == {file["id"]}
        history = (await alice.get(f"/api/notes/{slug}/revisions")).json()
        restored = await alice.post(
            f"/api/notes/{slug}/revisions/{history[0]['id']}/restore"
        )
        assert restored.status_code == 200, restored.text
        assert (await alice.get(file["url"])).status_code == 200

    async def test_an_upload_sweeps_its_uploaders_leftovers_only(
        self, make_client, pool
    ):
        alice = await _as(make_client, ALICE)
        bob = await _as(make_client, BOB)
        hers = (await _uploaded(alice, images.png(1, 1)))["id"]
        his = (await _uploaded(bob, images.png(1, 1)))["id"]
        await _age(pool, hers)
        await _age(pool, his)
        latest = (await _uploaded(alice, images.png(2, 2)))["id"]
        assert await _stored(pool) == {his, latest}

    async def test_uploading_a_picture_again_renews_its_week(self, make_client, pool):
        alice = await _as(make_client, ALICE)
        first = (await _uploaded(alice))["id"]
        await _age(pool, first, days=6)
        assert (await _uploaded(alice))["id"] == first
        renewed = await pool.fetchval(
            "SELECT uploaded_at > now() - interval '1 hour' FROM files"
            " WHERE id = $1::uuid",
            first,
        )
        assert renewed
