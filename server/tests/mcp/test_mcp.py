"""The MCP server ai-chat uses: same tools, same results, as the user the
endpoint resolved — over Streamable HTTP, through the real SDK."""

import asyncio
import json
from typing import Any, cast

import pytest

from notes.mcp.guide import INSTRUCTIONS, WRITING_GUIDE
from notes.mcp.tools import (
    ANONYMOUS_TOOLS,
    NOT_FOUND,
    TOOL_SPECS,
    ToolCallRefused,
    VaultTools,
    call_tool,
)
from notes.vault.models import Visibility
from notes.vault.use_cases.create_note import CreateNoteUseCase
from notes.vault.use_cases.delete_note import DeleteNoteUseCase
from notes.vault.use_cases.edit_note import EditNoteUseCase
from notes.vault.use_cases.list_backlinks import ListBacklinksUseCase
from notes.vault.use_cases.list_notes import ListNotesUseCase
from notes.vault.use_cases.list_revisions import ListRevisionsUseCase
from notes.vault.use_cases.read_note import ReadNoteUseCase
from notes.vault.use_cases.read_revision import ReadRevisionUseCase
from notes.vault.use_cases.restore_revision import RestoreRevisionUseCase
from notes.vault.use_cases.tags import ListTagsUseCase
from notes.vault.use_cases.translate_note import (
    DeleteTranslationUseCase,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteUseCase
from tests.conftest import add_note, add_user, sign_in
from tests.fakes import FakeNoteRepository

# The descriptions are part of the contract: the model reads them. The Nuxt
# app's, but for list_notes, rewritten with its search: by words, title first.
NUXT_DESCRIPTIONS = {
    "list_notes": (
        "List or search notes in the vault. Optional `query` finds notes with "
        "every one of its words, in any order, in the title or content "
        '(case-insensitive); a word also finds the longer words it begins ("kube" '
        'finds "Kubernetes"). Put a phrase in double quotes to find it word for '
        "word; a term with punctuation in it (user_id, node.js) is matched as "
        "written too. If no note has the words, they are looked for inside other "
        'words as well ("netes" finds "Kubernetes"). Notes with the words in the '
        "title come first, then the most recently updated. In `query`, #tag keeps "
        "the notes carrying that tag and status:draft (or ready, archived) those in "
        "that status. Optional `folder` is a slash-separated prefix that also "
        'includes nested folders (e.g. "Programming" matches notes in '
        '"Programming/Rust"). Returns items (id, title, folder, hasContent, '
        "updatedAt, visibility, tags, status, and snippet: up to three excerpts "
        "around the query's matches, or the beginning of the note), total count, "
        "and hasMore flag. Use get_note for full content. Default limit is 20."
    ),
    "get_note": (
        "Get full note by id. Returns title, description, content (CommonMark + "
        "GFM markdown), folder path, visibility tier, and timestamps. Returns an "
        "error if the id is not found or refers to a PRIVATE note owned by another "
        "user. A note may have versions in other languages: pass `language` to "
        "read the one in it, if there is one. The result says which version it is "
        "(`language`), the language the note was written in (`original_language`) "
        "and every language it can be read in (`languages`). Pass `section` (a "
        "heading's text or anchor) to read only that part: the result then has "
        "`section` {heading, anchor, content} in place of `content`."
    ),
    "create_note": (
        "Create a new note. `title` is required. `content` is CommonMark + GFM "
        "markdown. `description` is an optional one- or two-sentence summary (max "
        "500 chars). `folder` is a slash-separated path that nests folders "
        'implicitly (e.g. "Programming/Rust"); omit for a root-level note. '
        "`visibility` defaults to PROTECTED. `language` is the language it is "
        "written in (en, uk or cs), guessed from the text when omitted. `tags` say "
        "what it is about across folders; `status` is draft, ready or archived. "
        "Returns the new note's id and metadata."
    ),
    "update_note": (
        "Update a note by id. Any provided field is set; omitted fields are left "
        "unchanged. Pass `folder: null` or `description: null` to clear those "
        "fields. Returns the updated note. Errors if the id is not found, "
        "soft-deleted, or refers to a PRIVATE note owned by another user. Edits the "
        "note as written; a version in another language is written with "
        "set_translation. `language` corrects the language the note is written in. "
        "`tags` replaces the note's tags; `status: null` clears its status. To "
        "change part of the content, use edit_note instead: it sends only the "
        "change."
    ),
    "delete_note": (
        "Soft-delete a note by id. The row stays in the database with "
        "is_deleted=true and disappears from every read endpoint, but can be "
        "recovered manually if needed. Errors if the id is not found, already "
        "deleted, or refers to a PRIVATE note owned by another user."
    ),
    # Not the Nuxt app's: tags and notes in more than one language came after it.
    "list_tags": (
        "Every tag on a note you can read, with how many notes carry it, most used "
        'first. Find a tag\'s notes with list_notes and query "#tag".'
    ),
    "set_translation": (
        "Write a note's version in another language — new, or replacing the one "
        "there is. `title` is required; `content` is the markdown in that "
        "language, `description` an optional summary. Folder, visibility and "
        "sharing stay the note's. A reader whose interface is in that language is "
        "shown this version; anyone else the original. Errors in the note's own "
        "language (edit that with update_note). Returns the version's id, "
        "language, title and every language the note now has."
    ),
    "delete_translation": (
        "Remove a note's version in one language; the note and its other versions "
        "stay. Errors if the note or that version is not there."
    ),
    # Not the Nuxt app's either: the notes that link to one came after it.
    "list_backlinks": (
        "List the notes that link to a note by id: every note you can read with a "
        "markdown or HTML link to this note's URL (/<slug>, or its id) in its text "
        "or in any of its language versions. A link written inside code does not "
        "count, nor a note's link to itself. Returns items (id, title, folder, and "
        "context: the sentence the link is in, as plain text with the link's own "
        "words kept), ordered by title; items is empty when nothing links to the "
        "note. Errors if the id is not found or refers to a PRIVATE note owned by "
        "another user. Use get_note to read one of them in full."
    ),
    # A change to part of a note, and its history: added with revisions.
    "edit_note": (
        "Change part of a note without sending all of it; prefer it to "
        "update_note for anything short of a rewrite. `edits` are exact "
        "replacements {old_text, new_text}, made in order: each old_text must "
        "occur exactly once (copy it from get_note, white space included). If one "
        "matches 0 or several times, the call fails, says which, and changes "
        "nothing. `section` (a heading's text or anchor) with `replace_section` "
        "rewrites everything under that heading; `append` adds markdown at the "
        "end of `section`, or of the note without one — for logs and journals. "
        "`title` renames it. `language` edits that version instead of the note as "
        "written. Returns id, language, title and updated_at."
    ),
    "list_revisions": (
        "A note's history, newest first: each earlier state a change replaced (up "
        "to 100 per version). Items: id, created_at (when it was replaced), "
        "author, via (web, or token: the API token named in `token`), language, "
        "title, size (characters). `language` lists that version's history "
        "instead of the note as written. Read one with get_revision; put it back "
        "with restore_revision. Errors if you may not edit the note."
    ),
    "get_revision": (
        "One earlier state of a note, from list_revisions: title, description and "
        "content, and for the note as written its folder, tags, status and "
        "visibility then."
    ),
    "restore_revision": (
        "Put an earlier state of a note back, from list_revisions: its title, "
        "description and content, and the folder, tags and status. Visibility and "
        "sharing stay as they are. The state it replaces is kept in the history, "
        "so a restore can be undone. Returns id, language, title and updated_at."
    ),
    "writing_guide": (
        "How to write a note's content in this vault: the Markdown it draws, chart "
        "blocks (line, bar, area, pie, scatter from CSV), mermaid diagrams "
        "(flowchart, sequence), footnotes for sources, callouts (note, tip, "
        "important, warning, caution), math in TeX, links between notes that "
        "become backlinks, folding headings, tasks, the HTML allowed, and what "
        "tags, status and language are for. Read it before writing anything beyond "
        "plain text."
    ),
}

ACCEPT = {"Accept": "application/json, text/event-stream"}


def _vault(notes: FakeNoteRepository) -> VaultTools:
    return VaultTools(
        list_notes=ListNotesUseCase(notes),
        read_note=ReadNoteUseCase(notes),
        create_note=CreateNoteUseCase(notes),
        update_note=UpdateNoteUseCase(notes),
        delete_note=DeleteNoteUseCase(notes),
        save_translation=SaveTranslationUseCase(notes),
        delete_translation=DeleteTranslationUseCase(notes),
        list_tags=ListTagsUseCase(notes),
        list_backlinks=ListBacklinksUseCase(notes),
        edit_note=EditNoteUseCase(notes),
        list_revisions=ListRevisionsUseCase(notes),
        read_revision=ReadRevisionUseCase(notes),
        restore_revision=RestoreRevisionUseCase(notes),
    )


class TestTheToolsThemselves:
    def test_names_and_descriptions_are_the_nuxt_ones(self):
        assert {spec.name: spec.description for spec in TOOL_SPECS} == NUXT_DESCRIPTIONS

    def test_update_note_takes_null_for_folder_and_description_only(self):
        schema = next(s for s in TOOL_SPECS if s.name == "update_note").input_schema
        assert schema["required"] == ["id"]
        assert schema["properties"]["folder"]["type"] == ["string", "null"]
        assert schema["properties"]["description"]["anyOf"] == [
            {"type": "string", "maxLength": 500},
            {"type": "null"},
        ]
        assert schema["additionalProperties"] is False

    async def test_list_notes_shape(self):
        notes = FakeNoteRepository()
        notes.add(slug="a", folder="P/Rust", content="hello there", title="A")
        result = await call_tool("list_notes", {"query": "there"}, "u1", _vault(notes))
        assert list(result) == ["items", "total", "hasMore"]
        item = result["items"][0]
        assert list(item) == [
            "id",
            "title",
            "folder",
            "visibility",
            "hasContent",
            "snippet",
            "updatedAt",
            "languages",
            "tags",
            "status",
        ]
        assert (item["visibility"], item["hasContent"], item["snippet"]) == (
            "PROTECTED",
            True,
            "hello there",
        )

    async def test_the_limit_defaults_to_20_and_caps_at_100(self):
        notes = FakeNoteRepository()
        for n in range(25):
            notes.add(slug=f"n{n}")
        vault = _vault(notes)
        assert len((await call_tool("list_notes", {}, "u", vault))["items"]) == 20
        result = await call_tool("list_notes", {"limit": 500, "offset": 20}, "u", vault)
        assert (len(result["items"]), result["hasMore"]) == (5, False)

    async def test_create_update_delete_results(self):
        notes = FakeNoteRepository()
        vault = _vault(notes)
        created = await call_tool(
            "create_note",
            {
                "title": " Hi ",
                "folder": " ",
                "description": "d",
                "visibility": "PRIVATE",
            },
            "u1",
            vault,
        )
        assert list(created) == [
            "id",
            "title",
            "description",
            "folder",
            "visibility",
            "created_at",
            "updated_at",
            "language",
            "tags",
            "status",
        ]
        assert (created["title"], created["folder"], created["visibility"]) == (
            "Hi",
            None,
            "PRIVATE",
        )
        assert notes.rows[0].owner == "u1"

        updated = await call_tool(
            "update_note",
            {"id": created["id"], "folder": "F", "description": None},
            "u1",
            vault,
        )
        assert list(updated) == [
            "id",
            "title",
            "description",
            "folder",
            "visibility",
            "updated_at",
        ]
        assert (updated["folder"], updated["description"]) == ("F", None)

        # PRIVATE, so another user gets "not found" from every tool.
        for tool in ("get_note", "update_note", "delete_note"):
            assert await call_tool(tool, {"id": created["id"]}, "u2", vault) == {
                "error": "Note not found"
            }
        assert await call_tool("delete_note", {"id": created["id"]}, "u1", vault) == {
            "deleted": created["id"]
        }

    async def test_list_backlinks_shape(self):
        notes = FakeNoteRepository()
        target = notes.add(slug="ddd")
        notes.add(slug="a", title="A", folder="F", content="Read [the book](/ddd).")
        notes.add(slug="mine", owner="u1", visibility=Visibility.PRIVATE)
        vault = _vault(notes)

        result = await call_tool("list_backlinks", {"id": target.id}, "u1", vault)

        assert list(result) == ["items"]
        (item,) = result["items"]
        assert item == {
            "id": item["id"],
            "title": "A",
            "folder": "F",
            "context": "Read the book.",
        }
        assert await call_tool("list_backlinks", {"id": "mine"}, "u2", vault) == {
            "error": "Note not found"
        }

    async def test_an_empty_title_is_the_tool_error_the_nuxt_one_returned(self):
        vault = _vault(FakeNoteRepository())
        assert await call_tool("create_note", {"title": "   "}, "u", vault) == {
            "error": "Title is required"
        }

    async def test_public_notes_made_through_mcp_are_shared(self):
        notes = FakeNoteRepository()
        await call_tool(
            "create_note", {"title": "x", "visibility": "PUBLIC"}, "u", _vault(notes)
        )
        assert notes.rows[0].note.is_shared is True
        assert notes.rows[0].note.visibility is Visibility.PUBLIC

    @pytest.mark.parametrize(
        ("name", "arguments"),
        [
            ("get_note", {}),
            ("get_note", {"id": 5}),
            ("create_note", {"title": ""}),
            ("create_note", {"title": "t", "description": None}),
            ("create_note", {"title": "t", "visibility": "SECRET"}),
            ("update_note", {"id": "x", "title": None}),
            ("list_notes", {"limit": "ten"}),
            ("list_backlinks", {}),
        ],
    )
    async def test_arguments_off_the_schema_are_refused(self, name, arguments):
        with pytest.raises(ToolCallRefused, match="Input validation error"):
            await call_tool(name, arguments, "u", _vault(FakeNoteRepository()))

    async def test_an_unknown_tool(self):
        with pytest.raises(ToolCallRefused, match="Tool nope not found"):
            await call_tool("nope", {}, "u", _vault(FakeNoteRepository()))


def _messages(text: str) -> list[dict[str, Any]]:
    return [
        json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")
    ]


async def _rpc(
    client: Any, method: str, params: dict[str, Any] | None = None, **headers: str
) -> Any:
    response = await client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        headers={**ACCEPT, **headers},
    )
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    (message,) = _messages(response.text)
    return message["result"]


async def _tool(
    client: Any, name: str, arguments: dict[str, Any], **headers: str
) -> Any:
    result = await _rpc(
        client, "tools/call", {"name": name, "arguments": arguments}, **headers
    )
    (content,) = result["content"]
    assert content["type"] == "text"
    return json.loads(content["text"]), result


@pytest.mark.usefixtures("pool")
class TestOverHttp:
    async def test_a_token_that_is_not_valid_is_refused(self, client):
        # Not taken for anonymous: a revoked token would go on "working",
        # with every note it used to read gone from its results.
        response = await client.post(
            "/api/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            headers={**ACCEPT, "Authorization": "Bearer notes_pat_revoked"},
        )
        assert response.status_code == 401

    async def test_closed_to_anonymous_with_a_limit_of_zero(self, make_client):
        client = await make_client(NOTES_MCP_ANONYMOUS_RATE_LIMIT="0")
        response = await client.post(
            "/api/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            headers=ACCEPT,
        )
        assert response.status_code == 401

    async def test_initialize_and_list_the_tools(self, client):
        await sign_in(client, "dev@example.com")
        init = await _rpc(
            client,
            "initialize",
            {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "test", "version": "1"},
            },
        )
        assert init["serverInfo"] == {"name": "notes", "version": "1.0.0"}
        # What a client may give its model before any tool: where to read up.
        assert init["instructions"] == INSTRUCTIONS
        assert "writing_guide" in init["instructions"]
        tools = (await _rpc(client, "tools/list"))["tools"]
        assert [t["name"] for t in tools] == list(NUXT_DESCRIPTIONS)
        list_notes = tools[0]["inputSchema"]
        assert list_notes["properties"]["limit"] == {
            "type": "integer",
            "description": "Max items to return (default 20, max 100).",
        }
        assert list_notes["$schema"] == "http://json-schema.org/draft-07/schema#"

    async def test_tools_run_as_the_token_owner(self, client, pool):
        await add_user(pool, "bob", "bob@example.com")
        await add_note(pool, slug="bob-secret", owner="bob", visibility="PRIVATE")
        await add_note(pool, slug="alice-secret", owner="alice", visibility="PRIVATE")
        await sign_in(client, "bob@example.com")
        raw = (await client.post("/api/tokens", json={"name": "ai-chat"})).json()[
            "token"
        ]
        client.cookies.clear()
        bearer = {"Authorization": f"Bearer {raw}"}

        own, _ = await _tool(client, "get_note", {"id": "bob-secret"}, **bearer)
        assert own["slug"] == "bob-secret"
        assert list(own) == [
            "id",
            "slug",
            "title",
            "folder",
            "description",
            "content",
            "visibility",
            "is_shared",
            "created_at",
            "updated_at",
            "language",
            "original_language",
            "languages",
            "tags",
            "status",
        ]
        theirs, result = await _tool(
            client, "get_note", {"id": "alice-secret"}, **bearer
        )
        assert theirs == {"error": "Note not found"}
        assert result.get("isError", False) is False

        created, _ = await _tool(
            client, "create_note", {"title": "From chat"}, **bearer
        )
        owner = await pool.fetchval(
            "SELECT user_id FROM notes WHERE id = $1::uuid", created["id"]
        )
        assert owner == "bob"

        listed, _ = await _tool(client, "list_notes", {}, **bearer)
        assert {item["title"] for item in listed["items"]} == {
            "Bob Secret",
            "From chat",
        }

    async def test_an_agent_translates_a_note(self, client, pool):
        await add_note(pool, slug="hello", title="Hello", content="Text")
        await sign_in(client, "dev@example.com")
        note_id = await pool.fetchval("SELECT id::text FROM notes WHERE slug = 'hello'")

        saved, _ = await _tool(
            client,
            "set_translation",
            {"id": note_id, "language": "uk", "title": "Привіт", "content": "Текст"},
        )
        assert (saved["language"], saved["languages"]) == ("uk", ["en", "uk"])

        read, _ = await _tool(client, "get_note", {"id": note_id, "language": "uk"})
        assert (read["title"], read["original_language"]) == ("Привіт", "en")
        own, _ = await _tool(client, "get_note", {"id": note_id})
        assert own["title"] == "Hello"

        refused, _ = await _tool(
            client, "set_translation", {"id": note_id, "language": "en", "title": "x"}
        )
        assert refused["error"].endswith("edit it with update_note")

        gone, _ = await _tool(
            client, "delete_translation", {"id": note_id, "language": "uk"}
        )
        assert gone == {"deleted": "uk"}
        listed, _ = await _tool(client, "list_notes", {})
        assert listed["items"][0]["languages"] == ["en"]

    async def test_an_agent_tags_and_finds_by_tag(self, client):
        await sign_in(client, "dev@example.com")
        created, _ = await _tool(
            client,
            "create_note",
            {"title": "Sagas", "tags": ["#DDD", "messaging"], "status": "draft"},
        )
        assert (created["tags"], created["status"]) == (["ddd", "messaging"], "draft")
        await _tool(client, "create_note", {"title": "Plain"})

        listed, _ = await _tool(client, "list_notes", {"query": "#ddd"})
        assert [item["title"] for item in listed["items"]] == ["Sagas"]
        tags, _ = await _tool(client, "list_tags", {})
        assert tags == {
            "tags": [{"tag": "ddd", "notes": 1}, {"tag": "messaging", "notes": 1}]
        }

        refused, _ = await _tool(
            client, "update_note", {"id": created["id"], "tags": ["no good!"]}
        )
        assert "is not a tag" in refused["error"]

    async def test_an_agent_finds_what_links_to_a_note(self, client, pool):
        target = await add_note(pool, slug="ddd", title="DDD")
        await add_note(
            pool,
            slug="reading",
            title="Reading list",
            folder="Books",
            content="- [ ] Finish [the blue book](/ddd) by May",
        )
        await add_note(pool, slug="aside", content="`[not this](/ddd)`")
        await sign_in(client, "dev@example.com")

        found, result = await _tool(client, "list_backlinks", {"id": target})

        assert result.get("isError", False) is False
        assert found == {
            "items": [
                {
                    "id": found["items"][0]["id"],
                    "title": "Reading list",
                    "folder": "Books",
                    "context": "Finish the blue book by May",
                }
            ]
        }
        gone, _ = await _tool(client, "list_backlinks", {"id": "nope"})
        assert gone == {"error": "Note not found"}

    async def test_a_refused_call_is_an_error_result(self, client):
        await sign_in(client, "dev@example.com")
        result = await _rpc(client, "tools/call", {"name": "get_note", "arguments": {}})
        assert result["isError"] is True
        assert "Input validation error" in result["content"][0]["text"]

    async def test_a_search_by_words_with_excerpts(self, client, pool):
        far = "x" * 300
        await add_note(
            pool,
            slug="tuning",
            content=f"About postgres.{far}Then the index, last.{far}",
        )
        await add_note(pool, slug="titled", title="Postgres index", content="short")
        await add_note(pool, slug="other", content="postgres alone")
        await sign_in(client, "dev@example.com")

        listed, _ = await _tool(client, "list_notes", {"query": "index postgres"})

        assert listed["total"] == 2
        titled, tuning = listed["items"]
        assert titled["title"] == "Postgres index"  # the title first
        assert tuning["snippet"].startswith("About postgres.")
        assert " … " in tuning["snippet"]
        assert "Then the index, last." in tuning["snippet"]

    async def test_text_is_compact_json_with_iso_timestamps(self, client, pool):
        await add_note(pool, slug="n", content="é")
        await sign_in(client, "dev@example.com")
        result = await _rpc(
            client, "tools/call", {"name": "list_notes", "arguments": {}}
        )
        text = result["content"][0]["text"]
        assert text.startswith('{"items":[{"id":')
        assert "é" in text  # not escaped, as JSON.stringify did not
        assert json.loads(text)["items"][0]["updatedAt"].endswith("Z")


TOOL_CALLS = "mcp_tool_duration_seconds_count"


def _calls(client: Any, caller: str = "user", **labels: str) -> float:
    registry = cast(Any, client._transport).app.state.metrics.registry
    return float(
        registry.get_sample_value(TOOL_CALLS, {**labels, "caller": caller}) or 0.0
    )


@pytest.mark.usefixtures("pool")
class TestEveryCallIsTimed:
    """/api/mcp is one route in the metrics; what was called through it is
    counted by tool, so the dashboard can say which tool is the slow one."""

    async def test_by_tool_and_how_it_ended(self, client):
        await sign_in(client, "dev@example.com")
        await _tool(client, "list_notes", {})
        await _rpc(client, "tools/call", {"name": "get_note", "arguments": {}})

        assert _calls(client, tool="list_notes", outcome="ok") == 1
        assert _calls(client, tool="get_note", outcome="refused") == 1

    async def test_a_name_that_is_no_tool_is_one_series(self, client):
        # The name is the client's to make up; a label is kept for the whole
        # retention, so whatever it was it counts as "unknown".
        await sign_in(client, "dev@example.com")
        for name in ("drop_notes", "drop_notes_2"):
            result = await _rpc(client, "tools/call", {"name": name, "arguments": {}})
            assert result["isError"] is True

        assert _calls(client, tool="unknown", outcome="refused") == 2
        assert _calls(client, tool="drop_notes", outcome="refused") == 0

    async def test_a_crash_is_counted_as_failed(self, client, monkeypatch):
        async def crashing(*_: Any) -> Any:
            raise RuntimeError("the disk is on fire")

        monkeypatch.setattr("notes.mcp.server.call_tool", crashing)
        await sign_in(client, "dev@example.com")
        result = await _rpc(
            client, "tools/call", {"name": "list_notes", "arguments": {}}
        )

        assert result["content"][0]["text"] == "Internal error"
        assert _calls(client, tool="list_notes", outcome="failed") == 1


async def _anonymous_status(client: Any, **headers: str) -> int:
    response = await client.post(
        "/api/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
        headers={**ACCEPT, **headers},
    )
    return int(response.status_code)


@pytest.mark.usefixtures("pool")
class TestWithoutAToken:
    """Anybody may read the PUBLIC notes over MCP, as on the site — the
    reading tools only, a few at a time, so many per address."""

    async def test_the_reading_tools_only(self, client):
        init = await _rpc(
            client,
            "initialize",
            {
                "protocolVersion": "2025-06-18",
                "capabilities": {},
                "clientInfo": {"name": "test", "version": "1"},
            },
        )
        assert "read-only" in init["instructions"]
        tools = (await _rpc(client, "tools/list"))["tools"]
        assert [t["name"] for t in tools] == [
            spec.name for spec in TOOL_SPECS if spec.name in ANONYMOUS_TOOLS
        ]
        assert set(ANONYMOUS_TOOLS) == {
            "list_notes",
            "get_note",
            "list_tags",
            "list_backlinks",
            "writing_guide",
        }

    async def test_reads_the_public_notes_and_nothing_else(self, client, pool):
        await add_note(pool, slug="open", title="Open", visibility="PUBLIC")
        await add_note(pool, slug="members", title="Members", visibility="PROTECTED")
        await add_note(pool, slug="mine", title="Mine", visibility="PRIVATE")
        # Shared by link: readable by whoever holds its URL on the site, but
        # never listed, and not something MCP reads by link.
        await add_note(
            pool, slug="linked", title="Linked", visibility="PROTECTED", is_shared=True
        )

        listed, _ = await _tool(client, "list_notes", {})
        assert [item["title"] for item in listed["items"]] == ["Open"]
        assert listed["total"] == 1

        found, _ = await _tool(client, "get_note", {"id": "open"})
        assert found["slug"] == "open"
        for hidden in ("members", "mine", "linked"):
            refused, _ = await _tool(client, "get_note", {"id": hidden})
            assert refused == NOT_FOUND

    async def test_writes_nothing(self, client, pool):
        await add_note(pool, slug="open", title="Open", visibility="PUBLIC")
        for name, arguments in (
            ("create_note", {"title": "Spam"}),
            ("delete_note", {"id": "open"}),
            ("list_revisions", {"id": "open"}),
        ):
            result = await _rpc(
                client, "tools/call", {"name": name, "arguments": arguments}
            )
            assert result["isError"] is True
            assert "needs an API token" in result["content"][0]["text"]
        result = await _rpc(client, "tools/call", {"name": "drop", "arguments": {}})
        assert result["content"][0]["text"] == "MCP error -32602: Tool drop not found"
        assert await pool.fetchval("SELECT count(*) FROM notes") == 1
        assert await pool.fetchval(
            "SELECT is_deleted FROM notes WHERE slug = 'open'"
        ) is False

    async def test_counted_as_anonymous(self, client):
        await _tool(client, "list_notes", {})
        assert _calls(client, "anonymous", tool="list_notes", outcome="ok") == 1
        assert _calls(client, tool="list_notes", outcome="ok") == 0

    async def test_so_many_requests_per_address(self, make_client):
        client = await make_client(NOTES_MCP_ANONYMOUS_RATE_LIMIT="3")
        for _ in range(3):
            assert await _anonymous_status(client) == 200
        response = await client.post(
            "/api/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
            headers=ACCEPT,
        )
        assert response.status_code == 429
        assert int(response.headers["retry-after"]) >= 1
        assert response.json()["code"] == "too_many_requests"
        # Somebody signed in is not counted against it.
        await sign_in(client, "dev@example.com")
        assert (await _rpc(client, "tools/list"))["tools"]

    async def test_each_address_its_own_allowance_behind_the_proxy(
        self, make_client
    ):
        client = await make_client(
            NOTES_MCP_ANONYMOUS_RATE_LIMIT="1", NOTES_TRUST_PROXY="true"
        )
        first = {"CF-Connecting-IP": "203.0.113.1"}
        assert await _anonymous_status(client, **first) == 200
        assert await _anonymous_status(client, **first) == 429
        second = {"CF-Connecting-IP": "203.0.113.2"}
        assert await _anonymous_status(client, **second) == 200

    async def test_takes_turns_and_says_when_it_is_busy(
        self, make_client, monkeypatch
    ):
        client = await make_client(NOTES_MCP_ANONYMOUS_CONCURRENCY="1")
        monkeypatch.setattr("notes.mcp.server.ANONYMOUS_WAIT_SECONDS", 0.05)
        release = asyncio.Event()

        async def slow(*_: Any, **__: Any) -> Any:
            await release.wait()
            return {"items": []}

        monkeypatch.setattr("notes.mcp.server.call_tool", slow)
        call = {"name": "list_notes", "arguments": {}}
        first = asyncio.create_task(_rpc(client, "tools/call", call))
        await asyncio.sleep(0.01)
        second = await _rpc(client, "tools/call", call)
        assert second["isError"] is True
        assert "busy" in second["content"][0]["text"]
        release.set()
        assert (await first).get("isError", False) is False
        assert _calls(client, "anonymous", tool="list_notes", outcome="busy") == 1


@pytest.mark.usefixtures("pool")
class TestOneConnectionPerCall:
    """A call holds one of the pool's ten connections, its tool's, and none
    while it waits — through the usual providers it held two, and ten calls
    at once deadlocked the pool until its timeout turned them into 503s."""

    @staticmethod
    def _slow_tool(client: Any, monkeypatch: Any) -> list[int]:
        """The tool waits a little, like a query, and notes how many of the
        app's connections are in use while it does."""
        app_pool = cast(Any, client._transport).app.state.pool
        in_use: list[int] = []

        async def slow(*_: Any, **__: Any) -> Any:
            in_use.append(app_pool.get_size() - app_pool.get_idle_size())
            await asyncio.sleep(0.2)
            return {"items": []}

        monkeypatch.setattr("notes.mcp.server.call_tool", slow)
        return in_use

    async def test_more_calls_than_the_pool_has_connections(
        self, client, monkeypatch
    ):
        await sign_in(client, "dev@example.com")
        in_use = self._slow_tool(client, monkeypatch)
        call = {"name": "list_notes", "arguments": {}}
        started = asyncio.get_running_loop().time()
        results = await asyncio.gather(
            *(_rpc(client, "tools/call", call) for _ in range(12))
        )
        elapsed = asyncio.get_running_loop().time() - started

        assert all(not result.get("isError", False) for result in results)
        # Ten at a time, then two: well inside the pool's five-second wait.
        assert elapsed < 2
        assert max(in_use) <= 10

    async def test_anonymous_calls_hold_no_more_than_their_slots(
        self, make_client, monkeypatch
    ):
        client = await make_client(NOTES_MCP_ANONYMOUS_CONCURRENCY="2")
        in_use = self._slow_tool(client, monkeypatch)
        call = {"name": "list_notes", "arguments": {}}
        results = await asyncio.gather(
            *(_rpc(client, "tools/call", call) for _ in range(6))
        )

        assert all(not result.get("isError", False) for result in results)
        assert max(in_use) <= 2


class TestTheWritingGuide:
    """What a model is told about writing a note: read out whole, and in step
    with what the app draws."""

    async def test_is_read_out_as_markdown(self, client):
        await sign_in(client, "dev@example.com")
        result = await _rpc(client, "tools/call", {"name": "writing_guide"})
        (content,) = result["content"]
        assert content["text"] == WRITING_GUIDE
        assert content["text"].startswith("# Writing a note in Notes")

    def test_says_the_charts_the_app_draws(self):
        from notes.shared.charts import CHART_TYPES, MAX_SERIES

        for chart_type in CHART_TYPES:
            assert f"`{chart_type}`" in WRITING_GUIDE
        assert f"At most {MAX_SERIES} series" in WRITING_GUIDE
        for setting in ("type", "title", "unit", "stacked"):
            assert f"`{setting}" in WRITING_GUIDE

    def test_says_the_diagrams_the_app_draws(self):
        # The types the client draws are this constant (a test in
        # tests/shared/test_diagrams.py holds the two together).
        from notes.shared.diagrams import MERMAID_KEYWORDS

        assert "```mermaid" in WRITING_GUIDE
        assert "## Diagrams" in WRITING_GUIDE
        for keyword in MERMAID_KEYWORDS:
            assert f"`{keyword}`" in WRITING_GUIDE
        assert "```mermaid diagrams" in INSTRUCTIONS
        assert '"not supported yet"' in WRITING_GUIDE

    def test_its_diagram_example_is_a_diagram(self):
        from notes.shared.diagrams import read_diagram

        example = WRITING_GUIDE.split("```mermaid\n", 1)[1].split("```", 1)[0]
        diagram = read_diagram(example)
        assert diagram is not None
        assert diagram.lines[0] == "Write → Good?"

    def test_says_the_languages_and_statuses_a_note_takes(self):
        from notes.vault.models import LANGUAGES, STATUSES

        for value in (*LANGUAGES, *STATUSES):
            assert f"`{value}`" in WRITING_GUIDE

    def test_and_the_fold_marker_the_client_reads(self):
        assert "<!-- collapsed -->" in WRITING_GUIDE

    def test_and_to_change_a_note_in_place_with_its_history_behind(self):
        names = {spec.name for spec in TOOL_SPECS}
        for tool in ("edit_note", "list_revisions", "get_revision", "restore_revision"):
            assert tool in names
            assert tool in WRITING_GUIDE
        for argument in ("old_text", "new_text", "replace_section", "append"):
            assert f"`{argument}`" in WRITING_GUIDE or argument in WRITING_GUIDE
        assert "edit_note" in INSTRUCTIONS
        assert "restore_revision" in INSTRUCTIONS

    def test_and_that_a_note_tagged_template_is_one(self):
        assert "tagged `template`" in WRITING_GUIDE
        assert "`#template`" in WRITING_GUIDE
        for placeholder in ("{{date}}", "{{title}}"):
            assert f"`{placeholder}`" in WRITING_GUIDE

    def test_says_the_callout_types_the_client_draws(self):
        # The client's list is this constant (tests/shared/test_callouts.py).
        from notes.shared.callouts import CALLOUT_TYPES

        assert "## Callouts" in WRITING_GUIDE
        for callout_type in CALLOUT_TYPES:
            assert f"`[!{callout_type.upper()}]`" in WRITING_GUIDE
            assert f"[!{callout_type.upper()}]" in INSTRUCTIONS
        assert "> [!note]- " in WRITING_GUIDE
        assert "+` makes it foldable" in WRITING_GUIDE

    def test_its_callout_examples_are_callouts(self):
        from notes.shared.api.seo import render_markdown

        example = WRITING_GUIDE.split("## Callouts", 1)[1].split("```md\n", 1)[1]
        html = render_markdown(example.split("```", 1)[0])
        assert html.count("<blockquote>") == 3
        for label in ("Warning:", "Tip:", "Note:"):
            assert f"<strong>{label}</strong>" in html
        assert "[!" not in html

    def test_says_how_footnotes_are_written_and_where_sources_go(self):
        from notes.shared.api.seo import render_markdown

        assert "## Footnotes" in WRITING_GUIDE
        assert "[^1]" in INSTRUCTIONS
        assert 'rather than in a hand-made "Sources"' in WRITING_GUIDE
        example = WRITING_GUIDE.split("## Footnotes", 1)[1].split("```md\n", 1)[1]
        html = render_markdown(example.split("```", 1)[0])
        assert html.count("<sup>") == 2
        assert html.count("<li>") == 2
        assert "<p>A second paragraph is indented too.</p>" in html

    def test_says_how_math_is_written_and_that_prices_stay_text(self):
        from notes.shared.api.seo import render_markdown

        assert "## Math" in WRITING_GUIDE
        assert "$…$" in INSTRUCTIONS
        assert "`$E = mc^2$`" in WRITING_GUIDE
        assert '"it costs $5\n  and $10" is not math' in WRITING_GUIDE
        example = WRITING_GUIDE.split("## Math", 1)[1].split("```md\n", 1)[1]
        html = render_markdown(example.split("```", 1)[0])
        assert html == (
            "<pre><code>\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}</code></pre>\n"
        )


# ── Partial edits and history ────────────────────────────────────────────────

LOG = "Intro.\n\n## Log\n\n- day 1\n\n## Ideas\n\nNone yet.\n"


class TestEditNote:
    """edit_note against the fake: exact matches, all or nothing, sections."""

    async def test_replaces_exact_text_and_answers_without_it(self):
        notes = FakeNoteRepository()
        note = notes.add(slug="n", content="Hello world, hello.")
        result = await call_tool(
            "edit_note",
            {"id": note.id, "edits": [{"old_text": "world", "new_text": "there"}]},
            "u",
            _vault(notes),
        )
        assert list(result) == ["id", "language", "title", "updated_at"]
        assert notes.rows[0].note.content == "Hello there, hello."

    @pytest.mark.parametrize(
        ("old_text", "said"),
        [
            ("nowhere", "edit 2 of 2: old_text was not found"),
            # After the first edit: "1 two four".
            ("o", "edit 2 of 2: old_text was found 2 times"),
        ],
    )
    async def test_an_edit_that_does_not_match_once_changes_nothing(
        self, old_text, said
    ):
        notes = FakeNoteRepository()
        note = notes.add(slug="n", content="one two four")
        result = await call_tool(
            "edit_note",
            {
                "id": note.id,
                "edits": [
                    {"old_text": "one", "new_text": "1"},
                    {"old_text": old_text, "new_text": "x"},
                ],
            },
            "u",
            _vault(notes),
        )
        assert result["error"].startswith(said)
        assert result["error"].endswith("Nothing was changed.")
        assert notes.rows[0].note.content == "one two four"
        assert notes.updates == []

    async def test_a_section_replaced_or_added_to(self):
        notes = FakeNoteRepository()
        note = notes.add(slug="n", content=LOG)
        vault = _vault(notes)
        await call_tool(
            "edit_note",
            {"id": note.id, "section": "log", "append": "- day 2"},
            "u",
            vault,
        )
        await call_tool(
            "edit_note",
            {"id": note.id, "section": "Ideas", "replace_section": "Many."},
            "u",
            vault,
        )
        await call_tool("edit_note", {"id": note.id, "append": "The end."}, "u", vault)
        assert notes.rows[0].note.content == (
            "Intro.\n\n## Log\n\n- day 1\n- day 2\n\n## Ideas\n\nMany.\n\nThe end.\n"
        )

    async def test_a_section_that_is_not_there_lists_those_that_are(self):
        notes = FakeNoteRepository()
        note = notes.add(slug="n", content=LOG)
        result = await call_tool(
            "edit_note",
            {"id": note.id, "section": "Todo", "append": "x"},
            "u",
            _vault(notes),
        )
        assert result == {
            "error": 'No section "Todo" in the note; its sections are: log, ideas.'
        }

    async def test_get_note_reads_one_section_apart_from_content(self):
        notes = FakeNoteRepository()
        note = notes.add(slug="n", title="Journal", content=LOG)
        vault = _vault(notes)
        result = await call_tool(
            "get_note", {"id": note.id, "section": "## Log"}, "u", vault
        )
        assert list(result) == [
            "id",
            "slug",
            "title",
            "language",
            "updated_at",
            "section",
        ]
        assert result["section"] == {
            "heading": "## Log",
            "anchor": "log",
            "content": "- day 1",
        }
        missing = await call_tool(
            "get_note", {"id": note.id, "section": "nope"}, "u", vault
        )
        assert "its sections are: log, ideas" in missing["error"]

    async def test_out_of_reach_is_not_found(self):
        notes = FakeNoteRepository()
        note = notes.add(slug="n", owner="u2", visibility=Visibility.PRIVATE)
        result = await call_tool(
            "edit_note", {"id": note.id, "append": "x"}, "u1", _vault(notes)
        )
        assert result == {"error": "Note not found"}

    @pytest.mark.parametrize(
        "arguments",
        [
            {"id": "n", "edits": [{"old_text": "a"}]},
            {"id": "n", "edits": [{"old_text": "", "new_text": "b"}]},
            {"id": "n", "title": ""},
            {"id": "n", "language": "de", "append": "x"},
        ],
    )
    async def test_arguments_off_the_schema_are_refused(self, arguments):
        with pytest.raises(ToolCallRefused, match="Input validation error"):
            await call_tool("edit_note", arguments, "u", _vault(FakeNoteRepository()))


class TestHistoryTools:
    async def test_list_read_and_restore(self):
        notes = FakeNoteRepository()
        notes.names["u"] = "Una"
        note = notes.add(slug="n", title="Plan", content="the plan")
        vault = _vault(notes)
        await call_tool(
            "update_note", {"id": note.id, "content": ""}, "u", vault, token="ai-chat"
        )

        listed = await call_tool("list_revisions", {"id": note.id}, "u", vault)
        (row,) = listed["items"]
        assert list(row) == [
            "id",
            "created_at",
            "author",
            "via",
            "token",
            "language",
            "title",
            "size",
        ]
        assert (row["author"], row["via"], row["token"], row["size"]) == (
            "Una",
            "token",
            "ai-chat",
            8,
        )

        full = await call_tool(
            "get_revision", {"id": note.id, "revision": row["id"]}, "u", vault
        )
        assert (full["content"], full["visibility"], full["tags"]) == (
            "the plan",
            "PROTECTED",
            [],
        )

        restored = await call_tool(
            "restore_revision", {"id": note.id, "revision": row["id"]}, "u", vault
        )
        assert list(restored) == ["id", "language", "title", "updated_at"]
        assert notes.rows[0].note.content == "the plan"

    async def test_errors_a_model_can_act_on(self):
        notes = FakeNoteRepository()
        theirs = notes.add(slug="t", owner="u2", visibility=Visibility.PRIVATE)
        mine = notes.add(slug="m")
        vault = _vault(notes)
        for tool, arguments in (
            ("list_revisions", {"id": theirs.id}),
            ("get_revision", {"id": theirs.id, "revision": 1}),
            ("restore_revision", {"id": theirs.id, "revision": 1}),
        ):
            assert await call_tool(tool, arguments, "u1", vault) == NOT_FOUND
        for tool in ("get_revision", "restore_revision"):
            assert await call_tool(
                tool, {"id": mine.id, "revision": 7}, "u1", vault
            ) == {"error": "Revision 7 not found"}
        with pytest.raises(ToolCallRefused, match="Input validation error"):
            await call_tool(
                "get_revision", {"id": mine.id, "revision": "7"}, "u", vault
            )


@pytest.mark.usefixtures("pool")
class TestEveryWriteIsTheTokens:
    """Through MCP with an API token, every write keeps what it replaced and
    says which token made the change."""

    async def test_on_every_write_tool(self, client, pool):
        await add_user(pool, "bob", "bob@example.com")
        await sign_in(client, "bob@example.com")
        raw = (await client.post("/api/tokens", json={"name": "ai-chat"})).json()[
            "token"
        ]
        client.cookies.clear()
        bearer = {"Authorization": f"Bearer {raw}"}
        created, _ = await _tool(
            client,
            "create_note",
            {"title": "Log", "content": "## Days\n\n- 1"},
            **bearer,
        )
        note = created["id"]

        await _tool(client, "update_note", {"id": note, "title": "Journal"}, **bearer)
        await _tool(
            client,
            "edit_note",
            {"id": note, "section": "days", "append": "- 2"},
            **bearer,
        )
        await _tool(
            client,
            "set_translation",
            {"id": note, "language": "uk", "title": "Журнал", "content": "Один"},
            **bearer,
        )
        await _tool(
            client,
            "set_translation",
            {"id": note, "language": "uk", "title": "Журнал", "content": "Два"},
            **bearer,
        )
        await _tool(
            client, "delete_translation", {"id": note, "language": "uk"}, **bearer
        )

        own, _ = await _tool(client, "list_revisions", {"id": note}, **bearer)
        assert [(r["title"], r["token"], r["author"]) for r in own["items"]] == [
            ("Journal", "ai-chat", "Bob"),
            ("Log", "ai-chat", "Bob"),
        ]
        version, _ = await _tool(
            client, "list_revisions", {"id": note, "language": "uk"}, **bearer
        )
        assert [(r["size"], r["via"]) for r in version["items"]] == [
            (3, "token"),
            (4, "token"),
        ]

        oldest = own["items"][-1]["id"]
        restored, _ = await _tool(
            client, "restore_revision", {"id": note, "revision": oldest}, **bearer
        )
        assert restored["title"] == "Log"
        again, _ = await _tool(client, "list_revisions", {"id": note}, **bearer)
        assert again["items"][0]["token"] == "ai-chat"
        assert len(again["items"]) == 3

        # And in the app it reads as the token's, by name.
        await sign_in(client, "bob@example.com")
        rows = (await client.get(f"/api/notes/{note}/revisions")).json()
        assert {(r["via"], r["token"], r["yours"]) for r in rows} == {
            ("token", "ai-chat", True)
        }

    async def test_a_session_is_the_app(self, client, pool):
        await add_note(pool, slug="n", content="x")
        await sign_in(client, "dev@example.com")
        note_id = await pool.fetchval("SELECT id::text FROM notes")
        await _tool(client, "edit_note", {"id": note_id, "append": "y"})
        listed, _ = await _tool(client, "list_revisions", {"id": note_id})
        assert [(r["via"], r["token"]) for r in listed["items"]] == [("web", None)]


@pytest.mark.usefixtures("pool")
class TestTheNewToolsAreTimed:
    async def test_each_by_its_own_name(self, client, pool):
        await add_note(pool, slug="n", content="x")
        await sign_in(client, "dev@example.com")
        note_id = await pool.fetchval("SELECT id::text FROM notes")
        await _tool(client, "edit_note", {"id": note_id, "append": "y"})
        await _tool(client, "list_revisions", {"id": note_id})
        await _tool(client, "get_revision", {"id": note_id, "revision": 1})
        await _rpc(client, "tools/call", {"name": "restore_revision", "arguments": {}})

        for tool in ("edit_note", "list_revisions", "get_revision"):
            assert _calls(client, tool=tool, outcome="ok") == 1, tool
        assert _calls(client, tool="restore_revision", outcome="refused") == 1
