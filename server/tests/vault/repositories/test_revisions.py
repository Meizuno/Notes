"""A note's history as Postgres keeps it: each write keeps the state it
replaced, in the same transaction and only when it changed; two writes at
once keep both states between them; retention cuts each version's history;
and the history is read within the scope its note is edited in."""

import asyncio

import asyncpg
import pytest

from notes.vault.exceptions import LanguageTaken
from notes.vault.models import Visibility, changes_from, translation_from
from notes.vault.repositories import SqlNoteRepository
from tests.conftest import add_note, add_user

pytestmark = pytest.mark.usefixtures("pool")


@pytest.fixture
async def connection(pool: asyncpg.Pool):
    async with pool.acquire() as connection:
        yield connection


@pytest.fixture
def notes(connection) -> SqlNoteRepository:
    return SqlNoteRepository(connection)


async def _contents(pool: asyncpg.Pool) -> list[str]:
    rows = await pool.fetch("SELECT content FROM note_revisions ORDER BY id")
    return [row["content"] for row in rows]


class TestKeeping:
    async def test_the_state_a_save_replaced_whole(self, pool, notes):
        await add_user(pool, "una", "una@example.com")
        await add_note(
            pool,
            slug="n",
            title="Old",
            content="old text",
            folder="F",
            description="d",
            visibility="PUBLIC",
            is_shared=True,
        )
        await notes.update(
            "una",
            "n",
            changes_from(content="new text", tags=["ddd"]),
            token="ai-chat",
        )

        (kept,) = await notes.revisions("una", "n") or []
        assert (kept.title, kept.size, kept.original, kept.language) == (
            "Old",
            8,
            True,
            "en",
        )
        assert (kept.author_id, kept.author, kept.token, kept.via) == (
            "una",
            "Una",
            "ai-chat",
            "token",
        )
        full = await notes.revision("una", "n", kept.id)
        assert full is not None
        assert (full.content, full.description, full.folder) == ("old text", "d", "F")
        assert (full.tags, full.status) == ((), None)
        assert (full.visibility, full.is_shared) == (Visibility.PUBLIC, True)

    async def test_nothing_when_nothing_changed(self, pool, notes):
        await add_note(pool, slug="n", title="T", content="c")
        await notes.update("u", "n", changes_from(title="T", content="c"))
        await notes.update("u", "n", changes_from(folder=None, description=None))
        assert await notes.revisions("u", "n") == []
        # Any one field the state holds is a change.
        await notes.update("u", "n", changes_from(status="draft"))
        assert len(await notes.revisions("u", "n") or []) == 1

    async def test_nothing_for_folding_a_section(self, pool, notes):
        # The note view saves a fold as a marker on the heading line; it is
        # the view's state, and a history of clicks would push out the rest.
        await add_note(pool, slug="n", content="## A\n\nText.\n")
        await notes.update(
            "u", "n", changes_from(content="## A <!-- collapsed -->\n\nText.\n")
        )
        await notes.save_translation(
            "u", "n", translation_from(language="uk", title="Тема", content="## Б\n")
        )
        await notes.save_translation(
            "u",
            "n",
            translation_from(
                language="uk", title="Тема", content="## Б   <!--collapsed-->\n"
            ),
        )
        assert await _contents(pool) == []
        await notes.update("u", "n", changes_from(content="## A\n\nMore.\n"))
        assert await _contents(pool) == ["## A <!-- collapsed -->\n\nText.\n"]

    async def test_an_author_without_a_name_goes_by_their_address(
        self, pool, notes
    ):
        await pool.execute(
            "INSERT INTO users (id, email) VALUES ('anon', 'anon@example.com')"
        )
        await add_note(pool, slug="n")
        await notes.update("anon", "n", changes_from(content="x"))
        (kept,) = await notes.revisions("anon", "n") or []
        assert kept.author == "anon@example.com"

    async def test_an_author_the_vault_does_not_know_has_no_name(self, pool, notes):
        await add_note(pool, slug="n")
        await notes.update("ghost", "n", changes_from(content="x"))
        (kept,) = await notes.revisions("ghost", "n") or []
        assert (kept.author_id, kept.author, kept.via) == ("ghost", None, "web")

    async def test_a_translation_its_own(self, pool, notes):
        await add_note(pool, slug="n", title="Hello")
        draft = translation_from(language="uk", title="Привіт", content="Один")
        await notes.save_translation("u", "n", draft)  # new: replaces nothing
        await notes.save_translation("u", "n", draft)  # the same: keeps nothing
        assert await notes.revisions("u", "n", "uk") == []
        changed = translation_from(language="uk", title="Привіт", content="Два")
        await notes.save_translation("u", "n", changed, token="ai-chat")

        (kept,) = await notes.revisions("u", "n", "uk") or []
        assert (kept.language, kept.original, kept.token) == ("uk", False, "ai-chat")
        full = await notes.revision("u", "n", kept.id)
        assert full is not None
        assert (full.content, full.folder, full.tags, full.visibility) == (
            "Один",
            None,
            None,
            None,
        )
        # Not the note's: its own history is still empty.
        assert await notes.revisions("u", "n") == []
        assert await notes.revisions("u", "n", "en") == []

    async def test_a_deleted_translation(self, pool, notes):
        await add_note(pool, slug="n")
        await notes.save_translation(
            "u", "n", translation_from(language="cs", title="Ahoj", content="Text")
        )
        assert await notes.delete_translation("u", "n", "cs", token="ai-chat")
        assert not await notes.delete_translation("u", "n", "cs")
        (gone,) = await notes.revisions("u", "n", "cs") or []
        assert (gone.title, gone.token) == ("Ahoj", "ai-chat")

    async def test_the_note_as_written_across_a_change_of_language(self, pool, notes):
        await add_note(pool, slug="n", content="Text")
        await notes.update("u", "n", changes_from(language="uk"))
        await notes.update("u", "n", changes_from(content="Текст"))
        kept = await notes.revisions("u", "n") or []
        assert [(r.language, r.original) for r in kept] == [("uk", True), ("en", True)]

    async def test_a_language_clash_keeps_nothing(self, pool, notes):
        await add_note(pool, slug="n")
        await notes.save_translation(
            "u", "n", translation_from(language="uk", title="Тема")
        )
        with pytest.raises(LanguageTaken):
            await notes.update("u", "n", changes_from(language="uk", content="x"))
        assert await _contents(pool) == []
        assert await pool.fetchval("SELECT content FROM notes") == ""

    async def test_a_write_waits_for_one_under_way(self, pool):
        # Without the note's row taken first, the second write would keep the
        # state it read before the first committed — "zero" twice — and the
        # first write's state would be in no revision at all.
        await add_note(pool, slug="n", content="zero")

        async def write(content: str) -> None:
            async with pool.acquire() as connection:
                await SqlNoteRepository(connection).update(
                    "u", "n", changes_from(content=content)
                )

        async with pool.acquire() as first:
            under_way = first.transaction()
            await under_way.start()
            await SqlNoteRepository(first).update(
                "u", "n", changes_from(content="one")
            )
            second = asyncio.create_task(write("two"))
            await asyncio.sleep(0.2)
            assert not second.done()  # held at the note's row
            await under_way.commit()
            await second

        assert await _contents(pool) == ["zero", "one"]
        assert await pool.fetchval("SELECT content FROM notes") == "two"


class TestRetention:
    @pytest.fixture(autouse=True)
    def small(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr("notes.vault.repositories.REVISIONS_KEPT", 3)
        monkeypatch.setattr("notes.vault.repositories.REVISIONS_ALWAYS_KEPT", 1)
        monkeypatch.setattr("notes.vault.repositories.REVISION_CHARACTERS_KEPT", 10)

    async def test_the_newest_of_each_version(self, pool, notes):
        await add_note(pool, slug="n", content="0")
        for n in range(1, 6):
            await notes.update("u", "n", changes_from(content=str(n)))
            await notes.save_translation(
                "u", "n", translation_from(language="uk", title="Тема", content=str(n))
            )
        assert [r.size for r in await notes.revisions("u", "n") or []] == [1, 1, 1]
        assert await _contents(pool) == ["2", "2", "3", "3", "4", "4"]

    async def test_fewer_when_they_are_large(self, pool, notes):
        await add_note(pool, slug="n", content="0123456789")
        await notes.update("u", "n", changes_from(content="abcdefgh"))
        await notes.update("u", "n", changes_from(content="xyz"))
        # 3 + 8 characters is past 10: the older state goes. The newest stays
        # whatever its size.
        assert await _contents(pool) == ["abcdefgh"]
        await notes.update("u", "n", changes_from(content="x" * 50))
        await notes.update("u", "n", changes_from(content="y"))
        assert await _contents(pool) == ["x" * 50]


class TestReading:
    async def test_only_where_the_viewer_may_edit(self, pool, notes):
        await add_note(pool, slug="mine", owner="u2", visibility="PRIVATE")
        await add_note(
            pool, slug="linked", owner="u2", visibility="PRIVATE", is_shared=True
        )
        for slug in ("mine", "linked"):
            await notes.update("u2", slug, changes_from(content="was secret"))
            (kept,) = await notes.revisions("u2", slug) or []
            assert await notes.revisions("u1", slug) is None
            assert await notes.revision("u1", slug, kept.id) is None
            assert await notes.revision("u2", slug, kept.id) is not None

    async def test_a_revision_is_its_own_notes_only(self, pool, notes):
        await add_note(pool, slug="a")
        await add_note(pool, slug="b")
        await notes.update("u", "a", changes_from(content="x"))
        (kept,) = await notes.revisions("u", "a") or []
        assert await notes.revision("u", "b", kept.id) is None
        assert await notes.revision("u", "a", kept.id + 1) is None

    async def test_gone_with_the_notes_row(self, pool, notes):
        note_id = await add_note(pool, slug="n")
        await notes.update("u", "n", changes_from(content="x"))
        await pool.execute("DELETE FROM notes WHERE id = $1::uuid", note_id)
        assert await pool.fetchval("SELECT count(*) FROM note_revisions") == 0

    async def test_a_soft_deleted_note_keeps_its_history_out_of_reach(
        self, pool, notes
    ):
        await add_note(pool, slug="n")
        await notes.update("u", "n", changes_from(content="x"))
        assert await notes.soft_delete("u", "n")
        assert await notes.revisions("u", "n") is None
        assert await pool.fetchval("SELECT count(*) FROM note_revisions") == 1
