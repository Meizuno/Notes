"""The notes that link to a note, as Postgres finds them: through the trigram
indexes, inside the viewer's scope, from any version of a note — and read
precisely by vault/links.py, so a mention in code or a longer slug is not a
link."""

import asyncpg
import pytest

from notes.vault.models import Backlink, translation_from
from notes.vault.repositories import Params, SqlNoteRepository, links_to
from tests.conftest import add_note

pytestmark = pytest.mark.usefixtures("pool")


@pytest.fixture
async def connection(pool: asyncpg.Pool):
    async with pool.acquire() as connection:
        yield connection


@pytest.fixture
def notes(connection) -> SqlNoteRepository:
    return SqlNoteRepository(connection)


def _slugs(found: list[Backlink] | None) -> list[str]:
    assert found is not None
    return [backlink.slug for backlink in found]


class TestWhatLinks:
    async def test_every_form_and_nothing_else(self, pool, notes):
        target = await add_note(pool, slug="ddd", title="DDD")
        await add_note(pool, slug="inline", content="See [the book](/ddd#part).")
        await add_note(pool, slug="by-id", content=f"Old [link](/{target.upper()}).")
        await add_note(pool, slug="older", content=f"Older [link](/notes/{target}).")
        await add_note(pool, slug="reference", content="[DDD][r] here\n\n[r]: /ddd")
        await add_note(pool, slug="html", content='<A HREF="/ddd?lang=uk">DDD</A>')
        # Mentions that are not links to it.
        await add_note(pool, slug="ddd-overview", content="[longer](/ddd-overview)")
        await add_note(pool, slug="coded", content="`[x](/ddd)`\n\n```\n[y](/ddd)\n```")
        await add_note(pool, slug="said", content="the /ddd page, [elsewhere](/x/ddd)")
        await add_note(pool, slug="shouted", content="[x](/DDD)")

        found = await notes.backlinks("u", "ddd")
        # By title: "By Id", "Html", "Inline", "Older", "Reference".
        assert _slugs(found) == ["by-id", "html", "inline", "older", "reference"]
        assert found is not None
        inline = found[2]
        assert (inline.title, inline.folder) == ("Inline", None)
        assert inline.context == "See the book."
        assert inline.context[slice(*inline.link)] == "the book"

    async def test_a_link_in_a_footnote_or_a_callout_is_a_link(self, pool, notes):
        await add_note(pool, slug="ddd")
        await add_note(
            pool,
            slug="cited",
            content="A claim.[^1]\n\n[^1]: Evans, [the blue book](/ddd), 2003.",
        )
        await add_note(pool, slug="boxed", content="> [!tip] Read [DDD](/ddd) first")
        found = await notes.backlinks("u", "ddd")
        assert found is not None
        assert [(b.slug, b.context) for b in found] == [
            ("boxed", "Read DDD first"),
            ("cited", "Evans, the blue book, 2003."),
        ]

    async def test_the_note_by_its_id_finds_the_same(self, pool, notes):
        target = await add_note(pool, slug="ddd")
        await add_note(pool, slug="a", content="[x](/ddd)")
        assert _slugs(await notes.backlinks("u", target)) == ["a"]

    async def test_a_note_linking_to_itself_is_not_listed(self, pool, notes):
        await add_note(pool, slug="ddd", content="Back to [the top](/ddd#top).")
        assert await notes.backlinks("u", "ddd") == []

    async def test_a_note_that_links_twice_is_listed_once(self, pool, notes):
        await add_note(pool, slug="ddd")
        await add_note(pool, slug="a", content="[one](/ddd) and [two](/ddd)")
        found = await notes.backlinks("u", "ddd")
        assert found is not None
        assert [(b.slug, b.context) for b in found] == [("a", "one and two")]


class TestWhoSeesThem:
    @pytest.fixture
    async def vault(self, pool) -> None:
        link = "[DDD](/ddd)"
        await add_note(pool, slug="ddd", visibility="PUBLIC", is_shared=True)
        await add_note(pool, slug="public", visibility="PUBLIC", content=link)
        await add_note(pool, slug="protected", content=link)
        await add_note(
            pool, slug="alice-own", owner="alice", visibility="PRIVATE", content=link
        )
        await add_note(
            pool, slug="bob-own", owner="bob", visibility="PRIVATE", content=link
        )
        # Shared by link: readable by its URL, never listed — here neither.
        await add_note(
            pool,
            slug="bob-shared",
            owner="bob",
            visibility="PRIVATE",
            is_shared=True,
            content=link,
        )
        await add_note(
            pool, slug="deleted", visibility="PUBLIC", is_deleted=True, content=link
        )

    @pytest.mark.usefixtures("vault")
    async def test_only_the_notes_the_viewer_may_see(self, notes):
        assert _slugs(await notes.backlinks(None, "ddd")) == ["public"]
        # Reading the note by its link opens that note, not the ones that
        # link to it: bob's shared note stays out of alice's list.
        for by_link in (False, True):
            assert _slugs(await notes.backlinks("alice", "ddd", by_link=by_link)) == [
                "alice-own",
                "protected",
                "public",
            ]
        assert _slugs(await notes.backlinks("bob", "ddd")) == [
            "bob-own",
            "bob-shared",
            "protected",
            "public",
        ]

    async def test_a_note_the_viewer_may_not_see_has_none(self, pool, notes):
        await add_note(pool, slug="secret", owner="bob", visibility="PRIVATE")
        await add_note(pool, slug="gone", is_deleted=True)
        await add_note(pool, slug="a", content="[s](/secret) [g](/gone)")
        assert await notes.backlinks("alice", "secret") is None
        assert await notes.backlinks("bob", "gone") is None
        assert await notes.backlinks("bob", "missing") is None
        assert _slugs(await notes.backlinks("bob", "secret")) == ["a"]

    async def test_a_shared_note_has_them_by_link_only(self, pool, notes):
        await add_note(
            pool, slug="draft", owner="bob", visibility="PRIVATE", is_shared=True
        )
        await add_note(pool, slug="a", visibility="PUBLIC", content="[d](/draft)")
        assert await notes.backlinks(None, "draft") is None
        assert _slugs(await notes.backlinks(None, "draft", by_link=True)) == ["a"]


class TestVersions:
    async def test_a_link_in_a_translation_counts(self, pool, notes):
        await add_note(pool, slug="ddd")
        await add_note(pool, slug="a", title="Alpha", content="No link here.")
        await notes.save_translation(
            "u",
            "a",
            translation_from(language="uk", title="Альфа", content="Див. [DDD](/ddd)."),
        )
        found = await notes.backlinks("u", "ddd")
        assert found is not None
        # Titled as written for a reader of no language in particular; the
        # words around the link from the version that has it.
        assert [(b.title, b.context) for b in found] == [("Alpha", "Див. DDD.")]

    async def test_titled_and_quoted_in_the_readers_language(self, pool, notes):
        await add_note(pool, slug="ddd")
        await add_note(pool, slug="a", title="Alpha", content="Read [DDD](/ddd).")
        await add_note(pool, slug="b", title="Beta", content="See [DDD](/ddd).")
        await notes.save_translation(
            "u",
            "a",
            translation_from(language="uk", title="Альфа", content="Читай [DDD](/ddd)"),
        )
        # b's version has no link: its title is the reader's, its words the
        # original's, which has one.
        await notes.save_translation(
            "u", "b", translation_from(language="uk", title="Бета", content="Немає.")
        )
        found = await notes.backlinks("u", "ddd", language="uk")
        assert found is not None
        assert [(b.title, b.context) for b in found] == [
            ("Альфа", "Читай DDD"),
            ("Бета", "See DDD."),
        ]
        english = await notes.backlinks("u", "ddd", language="en")
        assert english is not None
        assert [(b.title, b.context) for b in english] == [
            ("Alpha", "Read DDD."),
            ("Beta", "See DDD."),
        ]

    async def test_a_translation_of_the_note_itself_is_no_backlink(self, pool, notes):
        await add_note(pool, slug="ddd")
        await notes.save_translation(
            "u", "ddd", translation_from(language="uk", title="Д", content="[up](/ddd)")
        )
        assert await notes.backlinks("u", "ddd", language="uk") == []


class TestTheIndex:
    """Migration 000006's index of the keys a text's links point at — what
    finds the few notes worth reading, so a request never reads the vault."""

    async def test_files_a_text_under_every_key_its_links_point_at(self, pool):
        text = (
            '[a](/DDD#x) <A HREF="/notes/B">b</A> `[e](/e)` and /plain\n'
            "[r]: </c-d>\n[f](https://example.com/f) [g](/g/part)"
        )
        keys = await pool.fetchval("SELECT note_link_keys($1)", text)
        # Code and a path's end are not its business: links.py's.
        assert sorted(keys) == ["b", "c-d", "ddd", "e", "g"]

    @pytest.mark.parametrize(
        ("table", "index"),
        [
            ("notes", "notes_link_keys_idx"),
            ("note_translations", "note_translations_link_keys_idx"),
        ],
    )
    async def test_the_query_is_the_one_it_answers(self, connection, table, index):
        # With so few rows Postgres would rather scan; forbidding that shows
        # the statement's expression is the index's, as written.
        params = Params()
        where = links_to("ddd", "4f1c2a8e-0b6d-4c1e-9a7f-2d3b5c6e7f80", params)
        await connection.execute("SET enable_seqscan = off")
        try:
            plan = await connection.fetch(
                f"EXPLAIN SELECT 1 FROM {table} WHERE {where}", *params.values
            )
        finally:
            await connection.execute("RESET enable_seqscan")
        assert index in "\n".join(row[0] for row in plan)
