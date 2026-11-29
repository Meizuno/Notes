"""The note's rules — makeNoteSnippet and buildNoteUpdateData from
test/server/utils/notes.test.ts, and the create defaults createNote applied."""

import pytest

from notes.vault.exceptions import InvalidNote, TitleRequired
from notes.vault.models import (
    SEARCH_TERMS_MAX,
    UNSET,
    NoteChanges,
    Term,
    Visibility,
    changes_from,
    draft_from,
    make_excerpts,
    make_snippet,
    parse_search,
)


class TestMakeSnippet:
    def test_returns_none_for_empty_content(self):
        assert make_snippet("") is None

    def test_windows_around_the_first_search_match(self):
        assert "WORLD" in (make_snippet("hello WORLD foo", "world") or "")

    def test_falls_back_to_a_leading_slice_with_no_or_unmatched_search(self):
        assert make_snippet("abc") == "abc"
        assert make_snippet("abc", "zzz") == "abc"

    def test_the_window_is_forty_either_side_with_ellipses(self):
        content = "a" * 100 + "NEEDLE" + "b" * 100
        snippet = make_snippet(content, "needle")
        assert snippet == "…" + "a" * 40 + "NEEDLE" + "b" * 40 + "…"

    def test_the_leading_slice_is_120_trimmed(self):
        content = "  " + "x" * 200
        assert make_snippet(content) == "x" * 118 + "…"

    def test_windows_the_earliest_match_of_any_term(self):
        content = "a" * 100 + "late" + "b" * 100 + "early"
        windowed = "…" + "a" * 40 + "late" + "b" * 40 + "…"
        assert make_snippet(content, "early late") == windowed


class TestParseSearch:
    def test_words_in_any_case_and_order(self):
        assert parse_search("  Kube  postgres ") == (
            Term("Kube", exact=False),
            Term("postgres", exact=False),
        )

    def test_a_quoted_phrase_is_exact(self):
        assert parse_search('rust "first   water" go') == (
            Term("rust", exact=False),
            Term("first water", exact=True),
            Term("go", exact=False),
        )

    def test_punctuation_inside_a_term_makes_it_exact(self):
        terms = parse_search("user_id node.js c++ e-mail мʼята")
        assert [t.exact for t in terms] == [True, True, True, True, False]

    def test_a_sentence_leaves_its_punctuation_behind(self):
        assert parse_search("postgres, (index) end. «тест»") == (
            Term("postgres", exact=False),
            Term("index", exact=False),
            Term("end", exact=False),
            Term("тест", exact=False),
        )

    def test_an_open_quote_is_just_a_character(self):
        assert parse_search('"open words') == (
            Term("open", exact=False),
            Term("words", exact=False),
        )

    def test_nothing_to_look_for(self):
        assert parse_search(None) == ()
        assert parse_search('  ""  , . ') == ()

    def test_a_term_twice_counts_once_and_there_is_a_ceiling(self):
        assert parse_search("Rust rust RUST") == (Term("Rust", exact=False),)
        many = " ".join(f"w{n}" for n in range(SEARCH_TERMS_MAX + 5))
        assert len(parse_search(many)) == SEARCH_TERMS_MAX


class TestMakeExcerpts:
    def test_one_excerpt_per_term_in_the_notes_order(self):
        content = "x" * 300 + "postgres" + "y" * 300 + "index" + "z" * 300
        assert make_excerpts(content, "index postgres") == (
            "…" + "x" * 80 + "postgres" + "y" * 80
            + " … " + "y" * 80 + "index" + "z" * 80 + "…"
        )

    def test_a_match_already_shown_adds_no_excerpt(self):
        # "index" is inside the window around "postgres": one excerpt, the
        # one "postgres" opened, eighty characters past "postgres".
        content = "x" * 200 + "postgres index" + "z" * 200
        assert make_excerpts(content, "postgres index") == (
            "…" + "x" * 80 + "postgres index" + "z" * 74 + "…"
        )

    def test_at_most_three_and_white_space_folded(self):
        parts = [f"{'.' * 200}w{n}" for n in range(5)]
        excerpts = make_excerpts("".join(parts), "w0 w1 w2 w3 w4") or ""
        assert excerpts.count(" … ") == 2
        assert "w3" not in excerpts
        assert make_excerpts("a\n\n  b needle c", "needle") == "a b needle c"

    def test_without_a_match_it_is_the_beginning(self):
        assert make_excerpts("abc", "zzz") == "abc"
        assert make_excerpts("abc") == "abc"
        assert make_excerpts("", "x") is None


class TestChangesFrom:
    """buildNoteUpdateData."""

    def test_writes_present_keys_only_trims_title_collapses_empty_folder_and_text(
        self,
    ):
        assert changes_from(title="  New  ", folder="", description="  ").written() == {
            "title": "New",
            "folder": None,
            "description": None,
        }
        assert changes_from().written() == {}

    def test_writes_is_shared_when_explicitly_present(self):
        assert changes_from(is_shared=True).written() == {"is_shared": True}
        assert changes_from(is_shared=False).written() == {"is_shared": False}

    def test_forces_is_shared_on_a_change_to_public_even_against_a_false_flag(self):
        expected = {"visibility": Visibility.PUBLIC, "is_shared": True}
        assert changes_from(visibility=Visibility.PUBLIC).written() == expected
        assert (
            changes_from(visibility=Visibility.PUBLIC, is_shared=False).written()
            == expected
        )

    def test_a_null_folder_clears_it(self):
        assert changes_from(folder=None).written() == {"folder": None}

    def test_an_empty_title_is_refused(self):
        with pytest.raises(TitleRequired):
            changes_from(title="   ")

    def test_unset_is_not_none(self):
        assert NoteChanges(folder=UNSET).written() == {}


class TestDraftFrom:
    """What createNote wrote into the row."""

    def test_collapses_empty_folder_and_description_and_forces_shared_for_public(self):
        draft = draft_from(
            title="Hello",
            content="body",
            folder="",
            description=None,
            visibility=Visibility.PUBLIC,
            is_shared=False,
        )
        assert (draft.folder, draft.description, draft.is_shared) == (None, None, True)

    def test_passes_is_shared_through_for_a_non_public_note(self):
        draft = draft_from(title="x", visibility=Visibility.PROTECTED, is_shared=True)
        assert draft.is_shared is True

    def test_defaults(self):
        draft = draft_from(title="  Hello ")
        assert draft.title == "Hello"
        assert draft.content == ""
        assert draft.visibility is Visibility.PROTECTED
        assert draft.is_shared is False

    def test_limits_count_as_javascript_counted(self):
        draft_from(title="a" * 300)
        with pytest.raises(InvalidNote):
            draft_from(title="😀" * 151)
        with pytest.raises(InvalidNote):
            draft_from(title="ok", folder="f" * 501)
