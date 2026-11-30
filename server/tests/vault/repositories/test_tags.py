"""Tags and a status, as Postgres keeps them: filters, counts, and the notes
that share a subject — always within what the viewer may see."""

import asyncpg
import pytest

from notes.vault.models import Criteria, Visibility, changes_from, draft_from
from notes.vault.repositories import SqlNoteRepository

pytestmark = pytest.mark.usefixtures("pool")


@pytest.fixture
async def connection(pool: asyncpg.Pool):
    async with pool.acquire() as connection:
        yield connection


@pytest.fixture
def notes(connection) -> SqlNoteRepository:
    return SqlNoteRepository(connection)


async def _note(
    notes: SqlNoteRepository,
    slug: str,
    *tags: str,
    owner: str = "u",
    content: str = "",
    status: str | None = None,
    private: bool = False,
) -> None:
    draft = draft_from(
        title=slug.replace("-", " ").title(),
        content=content,
        tags=tags,
        status=status,
        visibility=Visibility.PRIVATE if private else Visibility.PROTECTED,
        language="en",
    )
    await notes.create(owner, slug, draft)


async def _slugs(notes: SqlNoteRepository, viewer: str, **criteria) -> list[str]:
    page = await notes.search(viewer, Criteria(limit=100, **criteria))
    return sorted(item.slug for item in page.items)


class TestKeeping:
    async def test_created_and_changed_as_cleaned(self, notes):
        await _note(notes, "ddd", "#DDD", "Domain Driven", status="draft")
        found = await notes.find("u", "ddd")
        assert found is not None
        assert (found.tags, found.status) == (("ddd", "domain-driven"), "draft")

        changed = await notes.update(
            "u", "ddd", changes_from(tags=["events"], status=None)
        )
        assert changed is not None
        assert (changed.tags, changed.status) == (("events",), None)


class TestFiltering:
    async def test_a_hash_word_keeps_the_notes_with_that_tag(self, notes):
        await _note(notes, "a", "ddd", "messaging", content="sagas and outbox")
        await _note(notes, "b", "ddd", content="aggregates")
        await _note(notes, "c", "python", content="sagas in python")
        assert await _slugs(notes, "u", search="#ddd") == ["a", "b"]
        assert await _slugs(notes, "u", search="#ddd #messaging") == ["a"]
        assert await _slugs(notes, "u", search="#ddd sagas") == ["a"]
        assert await _slugs(notes, "u", tags=("python",)) == ["c"]

    async def test_and_a_status_word_its_status(self, notes):
        await _note(notes, "draft", status="draft")
        await _note(notes, "done", status="ready")
        await _note(notes, "none")
        assert await _slugs(notes, "u", search="status:draft") == ["draft"]
        assert await _slugs(notes, "u", status="ready") == ["done"]


class TestCounting:
    async def test_counts_only_what_the_viewer_may_see(self, notes):
        await _note(notes, "a", "ddd", "secret", owner="bob", private=True)
        await _note(notes, "b", "ddd")
        await _note(notes, "c", "ddd", "python")
        assert await notes.tag_counts("alice") == [("ddd", 2), ("python", 1)]
        assert await notes.tag_counts("bob") == [
            ("ddd", 3),
            ("python", 1),
            ("secret", 1),
        ]


class TestRelated:
    async def test_the_most_tags_in_common_first(self, notes):
        await _note(notes, "here", "ddd", "messaging", "python")
        await _note(notes, "one", "ddd")
        await _note(notes, "two", "ddd", "messaging")
        await _note(notes, "none", "go")
        related = await notes.related("u", "here")
        assert related is not None
        assert [n.slug for n in related] == ["two", "one"]

    async def test_never_beyond_what_the_viewer_may_see(self, notes):
        await _note(notes, "here", "ddd")
        await _note(notes, "theirs", "ddd", owner="bob", private=True)
        assert await notes.related("alice", "here") == []
        assert await notes.related("alice", "no-such-note") is None

    async def test_a_note_without_tags_has_none(self, notes):
        await _note(notes, "bare")
        assert await notes.related("u", "bare") == []
