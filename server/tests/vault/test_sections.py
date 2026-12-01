"""A note's sections as the client finds them — the headings its folds are
numbered by, the anchors its links jump to — and the changes MCP makes to
one: its body replaced, text added at its end or at the note's."""

import pytest

from notes.vault.exceptions import EditNotApplied, SectionNotFound
from notes.vault.models import TextEdit, apply_edits
from notes.vault.sections import (
    append_text,
    find_section,
    headings,
    replace_section,
    section_body,
    slugify,
)

NOTE = """\
Lead paragraph.

## Event Sourcing

Events are facts.

### Snapshots

Every 100 events.

## Log <!-- collapsed -->

- 2026-11-01: started
- 2026-11-02: kept going

## Notes

First.

## Notes

Second.
"""


class TestHeadings:
    def test_are_the_ones_the_client_folds(self):
        found = headings(NOTE)
        assert [(h.level, h.text, h.anchor) for h in found] == [
            (2, "Event Sourcing", "event-sourcing"),
            (3, "Snapshots", "snapshots"),
            (2, "Log", "log"),  # the fold marker is state, not words
            (2, "Notes", "notes"),
            (2, "Notes", "notes-1"),  # as markdown.ts numbers a second one
        ]

    def test_not_inside_a_fence_nor_without_a_space(self):
        text = "```md\n## Not a heading\n```\n#hashtag\n## Real one\n"
        assert [h.text for h in headings(text)] == ["Real one"]

    def test_anchor_is_the_words_a_reader_sees(self):
        text = "## The *Blue* [Book](/ddd) `v2` ##\n## Нові_дані\n## C++ & Rust!\n"
        assert [h.anchor for h in headings(text)] == [
            "the-blue-book-v2",
            "нові_дані",
            "c--rust",
        ]

    def test_slugify_is_markdown_ts_slugify(self):
        # lower case, punctuation dropped, letters of any language and marks
        # kept, each white space a dash — the client's own cases.
        assert slugify("  Event Sourcing ") == "event-sourcing"
        assert slugify("Що нового?") == "що-нового"
        assert slugify("Příliš žluťoučký") == "příliš-žluťoučký"
        assert slugify("a  b") == "a--b"


class TestFindingOne:
    @pytest.mark.parametrize(
        "wanted",
        ["event-sourcing", "#event-sourcing", "Event Sourcing", "event sourcing",
         "## Event Sourcing"],
    )
    def test_by_anchor_words_or_line(self, wanted):
        section = find_section(NOTE, wanted)
        assert section.heading.anchor == "event-sourcing"
        # It runs to the next heading of its level, its subsections in it.
        assert section_body(NOTE, section) == (
            "Events are facts.\n\n### Snapshots\n\nEvery 100 events."
        )

    def test_a_deeper_one_ends_at_the_next_heading(self):
        section = find_section(NOTE, "snapshots")
        assert section_body(NOTE, section) == "Every 100 events."

    def test_two_with_the_same_words_are_told_apart_by_anchor(self):
        assert section_body(NOTE, find_section(NOTE, "notes-1")) == "Second."
        # "notes" is the first one's anchor, so that is the one it names.
        assert section_body(NOTE, find_section(NOTE, "notes")) == "First."
        with pytest.raises(SectionNotFound, match=r"2 sections \(notes, notes-1\)"):
            find_section(NOTE, "NOTES")

    def test_a_missing_one_lists_those_there_are(self):
        with pytest.raises(
            SectionNotFound,
            match="its sections are: event-sourcing, snapshots, log, notes, notes-1",
        ):
            find_section(NOTE, "Changelog")
        with pytest.raises(SectionNotFound, match="it has no headings"):
            find_section("Just text.", "Log")


class TestReplacingOne:
    def test_its_body_goes_and_the_heading_stays(self):
        changed = replace_section(NOTE, "Event Sourcing", "Rewritten.\n")
        assert "## Event Sourcing\n\nRewritten.\n\n## Log <!-- collapsed -->" in changed
        assert "Snapshots" not in changed  # a subsection is part of it
        assert changed.startswith("Lead paragraph.\n\n")
        assert changed.endswith("Second.\n")

    def test_the_last_one(self):
        changed = replace_section(NOTE, "notes-1", "Third.")
        assert changed.endswith("## Notes\n\nFirst.\n\n## Notes\n\nThird.\n")

    def test_emptied(self):
        changed = replace_section(NOTE, "log", "")
        assert "## Log <!-- collapsed -->\n\n## Notes" in changed


class TestAppending:
    def test_a_list_item_continues_the_list(self):
        changed = append_text(NOTE, "- 2026-11-03: done", "Log")
        assert (
            "- 2026-11-02: kept going\n- 2026-11-03: done\n\n## Notes" in changed
        )

    def test_a_paragraph_is_a_block_of_its_own(self):
        changed = append_text(NOTE, "More facts.", "event-sourcing")
        # At the end of the section — after its subsection, before the next.
        assert "Every 100 events.\n\nMore facts.\n\n## Log" in changed

    def test_to_the_end_of_the_note(self):
        assert append_text(NOTE, "Last words.").endswith("Second.\n\nLast words.\n")
        assert append_text("- a\n- b\n\n", "- c") == "- a\n- b\n- c\n"
        assert append_text("| a |\n|---|\n| 1 |", "| 2 |").endswith("| 1 |\n| 2 |\n")
        assert append_text("", "First line.") == "First line.\n"

    def test_under_a_heading_with_nothing_under_it(self):
        assert append_text("## Empty\n## Next\n", "Now full.", "empty") == (
            "## Empty\n\nNow full.\n\n## Next\n"
        )

    def test_nothing_to_add_changes_nothing(self):
        assert append_text(NOTE, "\n\n", "Log") == NOTE


class TestExactEdits:
    def test_made_in_order_each_on_what_the_last_left(self):
        assert apply_edits(
            "one two three",
            [TextEdit("one", "1"), TextEdit("1 two", "1 2"), TextEdit("three", "")],
        ) == "1 2 "

    def test_one_that_matches_nothing_names_itself(self):
        with pytest.raises(EditNotApplied, match=r"^edit 2 of 2: old_text was not"):
            apply_edits("abc", [TextEdit("a", "x"), TextEdit("zzz", "y")])

    def test_one_that_matches_more_than_once_says_how_often(self):
        with pytest.raises(EditNotApplied, match=r"^the edit: old_text was found 3"):
            apply_edits("a, a, a", [TextEdit("a", "b")])

    def test_overlapping_matches_are_two(self):
        # Which of the two "aa" in "aaa" was meant is not said.
        with pytest.raises(EditNotApplied, match="found 2 times"):
            apply_edits("aaa", [TextEdit("aa", "b")])

    def test_white_space_counts(self):
        with pytest.raises(EditNotApplied, match="not found"):
            apply_edits("a  b", [TextEdit("a b", "c")])

    def test_an_empty_old_text_is_refused(self):
        with pytest.raises(EditNotApplied, match="old_text is empty"):
            apply_edits("abc", [TextEdit("", "x")])
