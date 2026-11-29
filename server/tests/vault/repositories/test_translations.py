"""Notes in more than one language, as Postgres keeps them: a version is read
in the reader's language when there is one, and the note as written when
there is not; the folder, visibility and links stay the note's."""

import asyncpg
import pytest

from notes.vault.exceptions import LanguageTaken
from notes.vault.models import (
    Criteria,
    TranslationDraft,
    changes_from,
    translation_from,
)
from notes.vault.repositories import SqlNoteRepository
from tests.conftest import add_note

pytestmark = pytest.mark.usefixtures("pool")


@pytest.fixture
async def connection(pool: asyncpg.Pool):
    async with pool.acquire() as connection:
        yield connection


@pytest.fixture
def notes(connection) -> SqlNoteRepository:
    return SqlNoteRepository(connection)


def _ukrainian(
    title: str = "Привіт", content: str = "Текст українською"
) -> TranslationDraft:
    return translation_from(language="uk", title=title, content=content)


class TestReadingAVersion:
    async def test_in_the_readers_language_when_there_is_one(self, pool, notes):
        await add_note(pool, slug="hello", title="Hello", content="English text")
        await notes.save_translation("u", "hello", _ukrainian())

        shown = await notes.find("u", "hello", language="uk")
        assert shown is not None
        assert (shown.title, shown.content, shown.language) == (
            "Привіт",
            "Текст українською",
            "uk",
        )
        assert (shown.original_language, shown.languages) == ("en", ("en", "uk"))
        assert shown.slug == "hello"  # the note's, whatever the version

    async def test_as_written_when_there_is_none(self, pool, notes):
        await add_note(pool, slug="hello", title="Hello")
        for language in (None, "cs", "en"):
            shown = await notes.find("u", "hello", language=language)
            assert shown is not None
            assert (shown.title, shown.language, shown.languages) == (
                "Hello",
                "en",
                ("en",),
            )


class TestWritingOne:
    async def test_a_second_save_rewrites_it(self, pool, notes):
        await add_note(pool, slug="hello")
        await notes.save_translation("u", "hello", _ukrainian("Перша"))
        saved = await notes.save_translation("u", "hello", _ukrainian("Друга"))
        assert saved is not None
        assert (saved.title, saved.languages) == ("Друга", ("en", "uk"))

    async def test_not_in_the_notes_own_language(self, pool, notes):
        await add_note(pool, slug="vitayu", language="uk")
        with pytest.raises(LanguageTaken):
            await notes.save_translation("u", "vitayu", _ukrainian())

    async def test_the_note_may_not_move_onto_a_translations_language(
        self, pool, notes
    ):
        await add_note(pool, slug="hello")
        await notes.save_translation("u", "hello", _ukrainian())
        with pytest.raises(LanguageTaken):
            await notes.update("u", "hello", changes_from(language="uk"))
        moved = await notes.update("u", "hello", changes_from(language="cs"))
        assert moved is not None
        assert (moved.original_language, moved.languages) == ("cs", ("cs", "uk"))

    async def test_another_users_private_note_is_out_of_reach(self, pool, notes):
        await add_note(pool, slug="theirs", owner="bob", visibility="PRIVATE")
        assert await notes.save_translation("alice", "theirs", _ukrainian()) is None
        assert not await notes.delete_translation("alice", "theirs", "uk")

    async def test_removing_one_leaves_the_note(self, pool, notes):
        await add_note(pool, slug="hello", title="Hello")
        await notes.save_translation("u", "hello", _ukrainian())
        assert await notes.delete_translation("u", "hello", "uk")
        assert not await notes.delete_translation("u", "hello", "uk")
        shown = await notes.find("u", "hello", language="uk")
        assert shown is not None
        assert (shown.title, shown.languages) == ("Hello", ("en",))


class TestListing:
    async def test_a_translation_finds_the_note_once(self, pool, notes):
        await add_note(pool, slug="hello", title="Hello", content="greetings")
        await notes.save_translation(
            "u", "hello", _ukrainian("Привіт", "вітання з Києва")
        )
        page = await notes.search("u", Criteria(search="вітання"))
        assert page.total == 1
        assert [item.slug for item in page.items] == ["hello"]

    async def test_each_note_in_the_readers_language(self, pool, notes):
        await add_note(pool, slug="hello", title="Hello")
        await add_note(pool, slug="plain", title="Plain")
        await notes.save_translation("u", "hello", _ukrainian("Привіт"))

        page = await notes.search("u", Criteria(language="uk"))
        assert sorted((i.title, i.languages) for i in page.items) == [
            ("Plain", ("en",)),
            ("Привіт", ("en", "uk")),
        ]
        tree = await notes.outline("u", "uk")
        assert sorted(n.title for n in tree) == ["Plain", "Привіт"]
        assert sorted(n.title for n in await notes.outline("u")) == ["Hello", "Plain"]
