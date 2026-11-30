"""A note's history against the fake: every way a note is changed keeps the
state it replaced — and only then — attributed to who made the change and
how; the history is bounded; a restore puts a state back and can be undone;
and only whoever may edit the note sees any of it.

The fake keeps revisions as the SQL does (tests/vault/repositories/
test_revisions.py holds the SQL to the same rules)."""

from typing import Any

import pytest

from notes.vault.exceptions import (
    EditNotApplied,
    LanguageTaken,
    NoteNotFound,
    RevisionNotFound,
    SectionNotFound,
)
from notes.vault.models import (
    REVISION_CHARACTERS_KEPT,
    REVISIONS_ALWAYS_KEPT,
    REVISIONS_KEPT,
    Note,
    RevisionSummary,
    TextEdit,
    Visibility,
)
from notes.vault.use_cases.edit_note import EditNoteCommand, EditNoteUseCase
from notes.vault.use_cases.list_revisions import (
    ListRevisionsCommand,
    ListRevisionsUseCase,
)
from notes.vault.use_cases.read_revision import (
    ReadRevisionCommand,
    ReadRevisionUseCase,
)
from notes.vault.use_cases.restore_revision import (
    RestoreRevisionCommand,
    RestoreRevisionUseCase,
)
from notes.vault.use_cases.translate_note import (
    DeleteTranslationCommand,
    DeleteTranslationUseCase,
    SaveTranslationCommand,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteCommand, UpdateNoteUseCase
from tests.fakes import FakeNoteRepository


@pytest.fixture
def notes():
    repository = FakeNoteRepository()
    repository.names["u1"] = "Una"
    return repository


async def _history(
    notes: FakeNoteRepository,
    key: str = "n",
    viewer: str = "u1",
    language: str | None = None,
) -> list[RevisionSummary]:
    return await ListRevisionsUseCase(notes).execute(
        ListRevisionsCommand(viewer, key, language)
    )


async def _update(
    notes: FakeNoteRepository,
    token: str | None = None,
    viewer: str = "u1",
    **fields: Any,
) -> Note:
    return await UpdateNoteUseCase(notes).execute(
        UpdateNoteCommand(viewer=viewer, key="n", token=token, **fields)
    )


async def _translate(
    notes: FakeNoteRepository,
    title: str = "Привіт",
    content: str = "Текст",
    token: str | None = None,
) -> Note:
    return await SaveTranslationUseCase(notes).execute(
        SaveTranslationCommand(
            viewer="u1",
            key="n",
            language="uk",
            title=title,
            content=content,
            token=token,
        )
    )


async def _edit(notes: FakeNoteRepository, **fields: Any) -> Note:
    return await EditNoteUseCase(notes).execute(
        EditNoteCommand(viewer="u1", key="n", **fields)
    )


class TestEveryChangeKeepsWhatItReplaced:
    async def test_a_save_in_the_app(self, notes):
        notes.add(slug="n", title="Old", content="old text", folder="F")
        await _update(notes, title="New", content="new text")

        (kept,) = await _history(notes)
        assert (kept.title, kept.size, kept.original, kept.language) == (
            "Old",
            len("old text"),
            True,
            "en",
        )
        assert (kept.author_id, kept.author, kept.token, kept.via) == (
            "u1",
            "Una",
            None,
            "web",
        )
        full = await ReadRevisionUseCase(notes).execute(
            ReadRevisionCommand("u1", "n", kept.id)
        )
        assert (full.content, full.folder, full.visibility) == (
            "old text",
            "F",
            Visibility.PROTECTED,
        )

    async def test_through_an_api_token_says_which(self, notes):
        notes.add(slug="n", content="a")
        await _update(notes, content="b", token="ai-chat")
        (kept,) = await _history(notes)
        assert (kept.token, kept.via) == ("ai-chat", "token")

    async def test_anything_the_state_holds_counts(self, notes):
        notes.add(slug="n", owner="u1")
        await _update(notes, visibility=Visibility.PRIVATE)
        await _update(notes, tags=("ddd",))
        await _update(notes, status="draft")
        assert len(await _history(notes)) == 3

    async def test_newest_first(self, notes):
        notes.add(slug="n", content="1")
        for text in ("2", "3", "4"):
            await _update(notes, content=text)
        assert [r.size for r in await _history(notes)] == [1, 1, 1]
        ids = [r.id for r in await _history(notes)]
        assert ids == sorted(ids, reverse=True)

    async def test_a_translation_has_a_history_of_its_own(self, notes):
        notes.add(slug="n", title="Hello")
        await _translate(notes)  # new: it replaces nothing
        await _translate(notes, title="Вітаю", token="ai-chat")
        await _update(notes, title="Hi")

        (version,) = await _history(notes, language="uk")
        assert (version.title, version.original, version.token) == (
            "Привіт",
            False,
            "ai-chat",
        )
        # The note's own language, or none, is the note as written.
        assert [r.title for r in await _history(notes, language="en")] == ["Hello"]
        assert [r.title for r in await _history(notes)] == ["Hello"]

    async def test_a_deleted_translation_is_kept(self, notes):
        notes.add(slug="n")
        await _translate(notes)
        await DeleteTranslationUseCase(notes).execute(
            DeleteTranslationCommand("u1", "n", "uk", token="ai-chat")
        )
        (gone,) = await _history(notes, language="uk")
        assert (gone.title, gone.token) == ("Привіт", "ai-chat")

    async def test_an_edit(self, notes):
        notes.add(slug="n", content="Hello world")
        await _edit(notes, edits=(TextEdit("world", "there"),), token="ai-chat")
        assert notes.rows[0].note.content == "Hello there"
        (kept,) = await _history(notes)
        assert kept.token == "ai-chat"


class TestNothingChangedKeepsNothing:
    async def test_a_save_of_the_same(self, notes):
        notes.add(slug="n", title="T", content="c")
        await _update(notes, title="T", content="c")
        await _update(notes, title="  T ")  # trimmed to what it was
        assert await _history(notes) == []

    async def test_a_section_folded_or_opened(self, notes):
        notes.add(slug="n", content="## A\n\nText.")
        await _update(notes, content="## A <!-- collapsed -->\n\nText.")
        await _update(notes, content="## A\n\nText.")
        assert await _history(notes) == []

    async def test_a_translation_saved_as_it_was(self, notes):
        notes.add(slug="n")
        await _translate(notes)
        await _translate(notes)
        assert await _history(notes, language="uk") == []

    async def test_an_edit_that_changes_nothing_writes_nothing(self, notes):
        notes.add(slug="n", title="T", content="same")
        before = notes.rows[0].note.updated_at
        await _edit(notes, edits=(TextEdit("same", "same"),))
        assert notes.updates == []
        assert notes.rows[0].note.updated_at == before


class TestRetention:
    async def test_the_newest_hundred_a_version(self, notes):
        notes.add(slug="n", content="0")
        for n in range(1, REVISIONS_KEPT + 6):
            await _update(notes, content=str(n))
        kept = await _history(notes)
        assert len(kept) == REVISIONS_KEPT
        # The oldest went: the first state kept is the one the sixth replaced.
        oldest = await ReadRevisionUseCase(notes).execute(
            ReadRevisionCommand("u1", "n", kept[-1].id)
        )
        assert oldest.content == "5"

    async def test_fewer_when_they_are_large(self, notes):
        big = REVISION_CHARACTERS_KEPT // 4
        notes.add(slug="n", content="x" * big)
        for n in range(REVISIONS_ALWAYS_KEPT + 3):
            await _update(notes, content=str(n) + "x" * big)
        # Ten always stay, whatever their size; past the budget, no more.
        assert len(await _history(notes)) == REVISIONS_ALWAYS_KEPT

    async def test_counted_for_each_version(self, notes):
        notes.add(slug="n")
        await _translate(notes)
        for n in range(3):
            await _translate(notes, content=f"Текст {n}")
            await _update(notes, content=f"text {n}")
        assert len(await _history(notes)) == 3
        assert len(await _history(notes, language="uk")) == 3


class TestRestoring:
    async def test_puts_the_text_and_its_filing_back(self, notes):
        notes.add(slug="n", title="Kept", content="the good text", folder="Old")
        await _update(notes, tags=("ddd",), status="ready")
        await _update(
            notes,
            title="Wiped",
            content="",
            folder="New",
            tags=(),
            status=None,
            token="ai-chat",
        )
        wiped = (await _history(notes))[0]

        note = await RestoreRevisionUseCase(notes).execute(
            RestoreRevisionCommand("u1", "n", wiped.id)
        )
        assert (note.title, note.content, note.folder) == (
            "Kept",
            "the good text",
            "Old",
        )
        assert (note.tags, note.status) == (("ddd",), "ready")

    async def test_keeps_what_it_replaced_so_it_can_be_undone(self, notes):
        notes.add(slug="n", content="first")
        await _update(notes, content="second")
        first = (await _history(notes))[0]
        await RestoreRevisionUseCase(notes).execute(
            RestoreRevisionCommand("u1", "n", first.id, token="ai-chat")
        )
        undo = (await _history(notes))[0]
        assert (undo.token, undo.size) == ("ai-chat", len("second"))
        await RestoreRevisionUseCase(notes).execute(
            RestoreRevisionCommand("u1", "n", undo.id)
        )
        assert notes.rows[0].note.content == "second"

    async def test_never_who_may_read_it(self, notes):
        # Made private after being public: an old text must not publish it.
        notes.add(slug="n", owner="u1", content="draft", visibility=Visibility.PUBLIC)
        await _update(notes, content="final")
        await _update(notes, visibility=Visibility.PRIVATE)
        public = (await _history(notes))[-1]
        assert public.id == 1
        note = await RestoreRevisionUseCase(notes).execute(
            RestoreRevisionCommand("u1", "n", public.id)
        )
        assert (note.content, note.visibility) == ("draft", Visibility.PRIVATE)

    async def test_a_translation(self, notes):
        notes.add(slug="n")
        await _translate(notes, title="Перший")
        await _translate(notes, title="Другий")
        (first,) = await _history(notes, language="uk")
        note = await RestoreRevisionUseCase(notes).execute(
            RestoreRevisionCommand("u1", "n", first.id)
        )
        assert (note.language, note.title) == ("uk", "Перший")

    async def test_a_deleted_translation_comes_back(self, notes):
        notes.add(slug="n")
        await _translate(notes)
        await DeleteTranslationUseCase(notes).execute(
            DeleteTranslationCommand("u1", "n", "uk")
        )
        (gone,) = await _history(notes, language="uk")
        note = await RestoreRevisionUseCase(notes).execute(
            RestoreRevisionCommand("u1", "n", gone.id)
        )
        assert (note.title, note.languages) == ("Привіт", ("en", "uk"))

    async def test_not_into_what_is_now_the_notes_own_language(self, notes):
        notes.add(slug="n")
        await _translate(notes)
        await DeleteTranslationUseCase(notes).execute(
            DeleteTranslationCommand("u1", "n", "uk")
        )
        (gone,) = await _history(notes, language="uk")
        await _update(notes, language="uk")
        with pytest.raises(LanguageTaken):
            await RestoreRevisionUseCase(notes).execute(
                RestoreRevisionCommand("u1", "n", gone.id)
            )

    async def test_a_revision_of_another_note_is_not_found(self, notes):
        notes.add(slug="n", content="a")
        notes.add(slug="other", content="b")
        await _update(notes, content="c")
        (kept,) = await _history(notes)
        with pytest.raises(RevisionNotFound):
            await ReadRevisionUseCase(notes).execute(
                ReadRevisionCommand("u1", "other", kept.id)
            )
        with pytest.raises(RevisionNotFound):
            await RestoreRevisionUseCase(notes).execute(
                RestoreRevisionCommand("u1", "n", 999)
            )


class TestOnlyWhoeverMayEditSeesIt:
    async def test_not_another_users_private_note(self, notes):
        notes.add(slug="n", owner="u2", visibility=Visibility.PRIVATE)
        for call in (
            ListRevisionsUseCase(notes).execute(ListRevisionsCommand("u1", "n")),
            ReadRevisionUseCase(notes).execute(ReadRevisionCommand("u1", "n", 1)),
            RestoreRevisionUseCase(notes).execute(
                RestoreRevisionCommand("u1", "n", 1)
            ),
        ):
            with pytest.raises(NoteNotFound):
                await call

    async def test_not_one_shared_by_link_either(self, notes):
        # Readable by whoever holds its URL; editable, and so its history
        # readable, by its owner only.
        notes.add(
            slug="n", owner="u2", visibility=Visibility.PRIVATE, is_shared=True
        )
        await _update(notes, viewer="u2", content="secret, removed")
        assert len(await _history(notes, viewer="u2")) == 1
        with pytest.raises(NoteNotFound):
            await _history(notes, viewer="u1")

    async def test_any_editor_of_a_shared_workspace_note(self, notes):
        notes.add(slug="n", owner="u2", visibility=Visibility.PUBLIC)
        await _update(notes, viewer="u2", content="changed")
        (kept,) = await _history(notes, viewer="u1")
        assert kept.author_id == "u2"


class TestEditing:
    async def test_edits_a_section_and_the_title_at_once(self, notes):
        notes.add(slug="n", title="Log", content="## Done\n\n- a\n\n## Todo\n\n- b\n")
        note = await _edit(
            notes,
            edits=(TextEdit("- b", "- c"),),
            section="done",
            append="- b",
            title="Journal",
        )
        assert note.content == "## Done\n\n- a\n- b\n\n## Todo\n\n- c\n"
        assert note.title == "Journal"
        assert len(await _history(notes)) == 1  # one write, one state kept

    async def test_all_or_nothing(self, notes):
        notes.add(slug="n", content="one two")
        with pytest.raises(EditNotApplied, match="edit 2 of 2"):
            await _edit(notes, edits=(TextEdit("one", "1"), TextEdit("three", "3")))
        with pytest.raises(SectionNotFound):
            await _edit(notes, edits=(TextEdit("one", "1"),), section="x", append="y")
        assert notes.rows[0].note.content == "one two"
        assert notes.updates == []

    async def test_a_version_in_another_language(self, notes):
        notes.add(slug="n", content="English")
        await _translate(notes, content="Український текст")
        note = await _edit(
            notes, language="uk", edits=(TextEdit("Український", "Новий"),)
        )
        assert (note.language, note.content) == ("uk", "Новий текст")
        assert notes.rows[0].note.content == "English"
        assert [r.language for r in await _history(notes, language="uk")] == ["uk"]

    async def test_not_a_version_there_is_not(self, notes):
        notes.add(slug="n")
        with pytest.raises(EditNotApplied, match="no version in cs"):
            await _edit(notes, language="cs", append="x")

    @pytest.mark.parametrize(
        ("fields", "message"),
        [
            ({}, "Nothing to change"),
            ({"replace_section": "x"}, "needs the section"),
            ({"section": "a", "replace_section": "x", "append": "y"}, "not both"),
            ({"section": "a"}, "give one of them"),
        ],
    )
    async def test_asks_for_something_that_makes_sense(self, notes, fields, message):
        notes.add(slug="n")
        with pytest.raises(EditNotApplied, match=message):
            await _edit(notes, **fields)

    async def test_in_the_editors_scope(self, notes):
        notes.add(slug="n", owner="u2", visibility=Visibility.PRIVATE)
        with pytest.raises(NoteNotFound):
            await _edit(notes, append="x")
