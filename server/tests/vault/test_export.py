"""The vault as Markdown files: the front matter, where each file goes, and
the zip they are written into (vault/export.py)."""

import io
import zipfile
from dataclasses import replace
from datetime import datetime

from notes.vault.export import (
    archive_name,
    as_markdown,
    entry_path,
    front_matter,
    zip_chunks,
)
from notes.vault.models import Note, Visibility


def note(**fields: object) -> Note:
    defaults: dict[str, object] = {
        "id": "0b7e3c1e-8c54-4a4e-9a51-3d2f7c0f1a11",
        "slug": "event-sourcing",
        "title": "Event Sourcing",
        "folder": "Programming/Patterns",
        "description": None,
        "content": "## Why\n\nBecause.",
        "visibility": Visibility.PROTECTED,
        "is_shared": False,
        "created_at": datetime(2026, 1, 2, 3, 4, 5, 678000),
        "updated_at": datetime(2026, 2, 3, 4, 5, 6),
        "tags": ("ddd", "c++"),
        "status": "draft",
    }
    # Typed as the fields of a Note, which a dict of them cannot say.
    return Note(**{**defaults, **fields})  # type: ignore[arg-type]


class TestTheFrontMatter:
    def test_says_what_the_note_is(self):
        assert front_matter(note()) == (
            "---\n"
            'title: "Event Sourcing"\n'
            'folder: "Programming/Patterns"\n'
            'tags: ["ddd", "c++"]\n'
            "status: draft\n"
            "language: en\n"
            "created: 2026-01-02T03:04:05.678Z\n"
            "updated: 2026-02-03T04:05:06.000Z\n"
            "---\n"
        )

    def test_says_null_for_what_it_has_not(self):
        bare = front_matter(note(folder=None, tags=(), status=None))
        assert "folder: null\n" in bare
        assert "tags: []\n" in bare
        assert "status: null\n" in bare

    def test_has_a_description_when_the_note_does(self):
        described = front_matter(note(description="Short: sweet"))
        assert 'title: "Event Sourcing"\ndescription: "Short: sweet"\n' in described

    def test_quotes_what_yaml_would_read_otherwise(self):
        tricky = front_matter(
            note(title='Say "yes": #1 \\ done\n\tnext\u2028', folder="Нотатки/Č")
        )
        assert 'title: "Say \\"yes\\": #1 \\\\ done\\n\\tnext\\u2028"\n' in tricky
        # Letters of any language stand as themselves.
        assert 'folder: "Нотатки/Č"\n' in tricky

    def test_a_version_is_in_its_language(self):
        version = replace(note(), title="Події", language="uk")
        assert "language: uk\n" in front_matter(version)
        assert 'title: "Події"\n' in front_matter(version)

    def test_the_text_follows_a_blank_line(self):
        assert as_markdown(note()).endswith("---\n\n## Why\n\nBecause.\n")
        assert as_markdown(note(content="")).endswith("---\n\n")


class TestWhereAFileGoes:
    def test_folders_are_directories(self):
        assert entry_path(note()) == "Programming/Patterns/event-sourcing.md"
        assert entry_path(note(folder=None)) == "event-sourcing.md"
        assert entry_path(note(folder="/A//B/")) == "A/B/event-sourcing.md"

    def test_a_version_in_another_language_sits_beside_the_note(self):
        version = replace(note(), language="uk")
        assert entry_path(version) == "Programming/Patterns/event-sourcing.uk.md"

    def test_from_a_folder_the_paths_start_at_it(self):
        whole = entry_path(note(), "Programming")
        assert whole == "Programming/Patterns/event-sourcing.md"
        inner = entry_path(note(), "Programming/Patterns/")
        assert inner == "Patterns/event-sourcing.md"

    def test_a_name_no_file_may_have_is_made_one(self):
        odd = note(folder='../a:b/./..  /x<y>?"z"|/', slug="s")
        assert entry_path(odd) == "a_b/x_y___z__/s.md"

    def test_the_archive_is_named_after_its_folder(self):
        assert archive_name() == "notes.zip"
        assert archive_name("Programming/Rust/") == "Rust.zip"
        assert archive_name("Нотатки") == "Нотатки.zip"
        assert archive_name("..") == "notes.zip"


class TestTheZip:
    @staticmethod
    def unpack(chunks: list[bytes]) -> zipfile.ZipFile:
        return zipfile.ZipFile(io.BytesIO(b"".join(chunks)))

    def test_holds_every_version_as_a_file(self):
        original = note()
        version = replace(original, title="Події", language="uk", content="Текст")
        chunks = list(zip_chunks([original, version]))

        # A part per file, then the directory: the archive goes out as it is
        # written.
        assert len(chunks) == 3
        archive = self.unpack(chunks)
        assert archive.testzip() is None
        assert archive.namelist() == [
            "Programming/Patterns/event-sourcing.md",
            "Programming/Patterns/event-sourcing.uk.md",
        ]
        assert archive.read(archive.namelist()[1]).decode() == as_markdown(version)
        info = archive.getinfo("Programming/Patterns/event-sourcing.md")
        assert info.date_time == (2026, 2, 3, 4, 5, 6)
        assert info.compress_type == zipfile.ZIP_DEFLATED

    def test_an_empty_vault_is_an_empty_archive(self):
        assert self.unpack(list(zip_chunks([]))).namelist() == []

    def test_two_notes_never_share_a_path(self):
        one = note(folder="a:b", slug="x")
        two = note(id="ffffffff-0000-4000-8000-000000000000", folder="a_b", slug="x")
        names = self.unpack(list(zip_chunks([one, two]))).namelist()
        assert names == ["a_b/x.md", "a_b/x-ffffffff.md"]
