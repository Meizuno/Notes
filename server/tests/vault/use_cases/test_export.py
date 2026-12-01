"""The export use case against the fake: whose notes, which versions."""

import pytest

from notes.vault.models import TranslationDraft, Visibility
from notes.vault.use_cases.export_notes import ExportNotesCommand, ExportNotesUseCase
from tests.fakes import FakeNoteRepository


@pytest.fixture
def notes():
    return FakeNoteRepository()


async def test_the_readers_notes_and_every_version(notes):
    mine = notes.add(slug="mine", owner="u1", visibility=Visibility.PRIVATE)
    notes.add(slug="theirs", owner="u2", visibility=Visibility.PRIVATE)
    notes.add(slug="shared", owner="u2", visibility=Visibility.PRIVATE, is_shared=True)
    notes.add(slug="filed", folder="A")
    notes.add(slug="gone", deleted=True)
    await notes.save_translation(
        "u1",
        "mine",
        TranslationDraft(language="uk", title="Моя", content="Текст", description=None),
    )

    found = await ExportNotesUseCase(notes).execute(ExportNotesCommand(viewer="u1"))

    assert [(n.slug, n.language) for n in found] == [
        ("mine", "en"),
        ("mine", "uk"),
        ("filed", "en"),
    ]
    assert found[1].title == "Моя"
    assert found[1].id == mine.id


async def test_a_folder_stops_at_its_boundary(notes):
    notes.add(slug="a", folder="Programming")
    notes.add(slug="b", folder="Programming/Rust")
    notes.add(slug="c", folder="Programming2")

    found = await ExportNotesUseCase(notes).execute(
        ExportNotesCommand(viewer="u1", folder="Programming")
    )

    assert [n.slug for n in found] == ["a", "b"]
