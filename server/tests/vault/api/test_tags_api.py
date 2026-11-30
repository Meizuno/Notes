"""Tags and a status over HTTP, and over MCP's list_tags."""

from typing import Any

import pytest

from tests.conftest import sign_in

pytestmark = pytest.mark.usefixtures("pool")


async def _create(client: Any, title: str, **fields: Any) -> dict[str, Any]:
    response = await client.post("/api/notes", json={"title": title, **fields})
    assert response.status_code == 200, response.text
    note: dict[str, Any] = response.json()
    return note


class TestOverHttp:
    async def test_a_note_carries_them(self, client):
        await sign_in(client, "dev@example.com")
        note = await _create(
            client, "DDD", tags=["#DDD", "Domain Driven"], status="draft"
        )
        assert (note["tags"], note["status"]) == (["ddd", "domain-driven"], "draft")
        cleared = await client.put(f"/api/notes/{note['slug']}", json={"status": None})
        assert cleared.json()["status"] is None
        assert cleared.json()["tags"] == ["ddd", "domain-driven"]

    async def test_what_is_no_tag_or_status_is_refused(self, client):
        await sign_in(client, "dev@example.com")
        bad_tag = await client.post("/api/notes", json={"title": "x", "tags": ["a!"]})
        assert bad_tag.status_code == 400
        bad_status = await client.post(
            "/api/notes", json={"title": "x", "status": "done"}
        )
        assert bad_status.status_code == 400

    async def test_the_tags_with_their_counts(self, client):
        await sign_in(client, "dev@example.com")
        await _create(client, "One", tags=["ddd"])
        await _create(client, "Two", tags=["ddd", "python"])
        assert (await client.get("/api/tags")).json() == [
            {"tag": "ddd", "notes": 2},
            {"tag": "python", "notes": 1},
        ]

    async def test_the_related_notes(self, client):
        await sign_in(client, "dev@example.com")
        here = await _create(client, "Here", tags=["ddd", "events"])
        await _create(client, "Close", tags=["ddd", "events"])
        await _create(client, "Far", tags=["ddd"])
        await _create(client, "Elsewhere", tags=["go"])
        related = (await client.get(f"/api/notes/{here['slug']}/related")).json()
        assert [n["title"] for n in related] == ["Close", "Far"]
        missing = await client.get("/api/notes/no-such-note/related")
        assert missing.status_code == 404

    async def test_a_list_says_them_and_filters_by_them(self, client):
        await sign_in(client, "dev@example.com")
        await _create(client, "Tagged", tags=["ddd"], status="ready")
        await _create(client, "Plain")
        lines = (await client.get("/api/notes", params={"search": "#ddd"})).text
        assert '"total":1' in lines
        assert '"tags":["ddd"],"status":"ready"' in lines
