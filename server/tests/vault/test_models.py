"""The note's rules — makeNoteSnippet and buildNoteUpdateData from
test/server/utils/notes.test.ts, and the create defaults createNote applied."""

import pytest

from notes.vault.exceptions import InvalidNote, LanguageNotSupported, TitleRequired
from notes.vault.models import (
    LANGUAGES,
    SEARCH_TERMS_MAX,
    STATUSES,
    TAGS_MAX,
    UNSET,
    NoteChanges,
    Term,
    Visibility,
    changes_from,
    draft_from,
    guess_language,
    language_of,
    make_excerpts,
    make_snippet,
    parse_search,
    search_filters,
    status_of,
    tag_of,
    tags_from,
    translation_from,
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


    def test_a_picture_is_no_words_to_show(self):
        pasted = "![image](data:image/png;base64," + "iVBORw0KGgo" * 50 + ")"
        uploaded = "![Shot](/api/files/0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c)"
        content = f"{pasted}\n\nIntro {uploaded} text"
        assert make_snippet(content) == "Intro  text"
        assert make_snippet(content, "text") == "\n\nIntro  text"
        assert make_snippet('<img src="data:image/gif;base64,R0lGOD==">Hi') == (
            '<img src="">Hi'
        )

    def test_a_note_that_is_only_pictures_has_no_snippet(self):
        assert make_snippet("![image](data:image/png;base64,AAAA)") is None


class TestWhatASnippetLeavesOut:
    """The markers of a callout, display math and a footnote are syntax a
    reader never sees; a snippet or an excerpt shows none of them."""

    def test_a_callout_marker_and_display_dollars(self):
        content = "> [!WARNING] Careful\n> Back up first.\n\n$$\nx^2\n$$"
        assert make_snippet(content) == "> Careful\n> Back up first.\n\n\nx^2"
        assert make_excerpts(content, "back") == "> Careful > Back up first. x^2"

    def test_footnote_labels_but_not_the_words_around_them(self):
        content = "A claim[^1] and more.\n\n[^1]: The source."
        assert make_snippet(content) == "A claim and more.\n\nThe source."
        assert make_excerpts(content, "source") == "A claim and more. The source."

    def test_an_inline_formula_and_an_escaped_dollar_stay(self):
        assert make_snippet("Costs \\$$5, and $x$.") == "Costs \\$$5, and $x$."
        assert make_snippet("> Not [!NOTE] at the start") == (
            "> Not [!NOTE] at the start"
        )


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


    def test_a_picture_is_no_words_to_show(self):
        pasted = "![image](data:image/png;base64," + "QUFB" * 400 + ")"
        content = f"{pasted} postgres index ![x](/api/files/x \"t\")"
        excerpts = make_excerpts(content, "postgres") or ""
        assert "base64" not in excerpts
        assert "api/files" not in excerpts
        assert make_excerpts(pasted, "postgres") is None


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


class TestLanguages:
    def test_a_text_is_guessed_by_its_letters(self):
        assert guess_language("Нотатка про Kubernetes та Postgres") == "uk"
        assert guess_language("Poznámka o tom, že čeština má háčky") == "cs"
        assert guess_language("A note about things") == "en"
        assert guess_language("") == "en"

    def test_code_in_a_ukrainian_note_leaves_it_ukrainian(self):
        text = "Як налаштувати сервер:\n\n```yaml\nkind: Deployment\nreplicas: 2\n```"
        assert guess_language(text) == "uk"

    def test_only_the_interfaces_languages(self):
        assert language_of("cs") == "cs"
        with pytest.raises(LanguageNotSupported, match="en, uk, cs"):
            language_of("de")
        assert LANGUAGES == ("en", "uk", "cs")

    def test_a_new_note_is_in_the_language_said_or_guessed(self):
        assert draft_from(title="Hi", language="cs").language == "cs"
        assert draft_from(title="Привіт", content="Текст").language == "uk"
        with pytest.raises(LanguageNotSupported):
            draft_from(title="Hi", language="xx")

    def test_a_translation_is_cleaned_as_a_note_is(self):
        draft = translation_from(language="uk", title="  Привіт  ", description=" ")
        assert (draft.title, draft.description) == ("Привіт", None)
        with pytest.raises(TitleRequired):
            translation_from(language="uk", title="  ")


class TestTags:
    def test_one_tag_however_it_is_typed(self):
        assert {tag_of(t) for t in ("#DDD", "ddd", " Ddd ")} == {"ddd"}
        assert tag_of("Domain Driven") == "domain-driven"
        assert tag_of("архітектура") == "архітектура"

    def test_the_punctuation_names_need(self):
        for tag in ("c++", "node.js", "ddd/aggregates", "web_dev"):
            assert tag_of(tag) == tag

    def test_what_is_no_tag(self):
        for raw in ("", "#", "-x", "a!b", "x" * 41):
            with pytest.raises(InvalidNote):
                tag_of(raw)

    def test_each_once_in_order_and_a_ceiling(self):
        assert tags_from(["#B", "a", "b"]) == ("b", "a")
        with pytest.raises(InvalidNote, match="at most"):
            tags_from([f"t{n}" for n in range(TAGS_MAX + 1)])

    def test_a_status_or_none(self):
        assert STATUSES == ("draft", "ready", "archived")
        assert status_of("ready") == "ready"
        assert status_of(None) is None
        with pytest.raises(InvalidNote):
            status_of("done")


class TestSearchFilters:
    def test_tags_and_a_status_are_taken_out_of_the_words(self):
        assert search_filters("#DDD messaging status:Draft #ddd") == (("ddd",), "draft")
        assert parse_search("#ddd messaging status:draft") == (
            Term("messaging", exact=False),
        )

    def test_what_is_not_a_valid_filter_stays_a_word(self):
        assert search_filters("status:done # #! words") == ((), None)
        assert [t.text for t in parse_search("status:done")] == ["status:done"]

    def test_a_quoted_hash_is_text(self):
        assert search_filters('"#include"') == ((), None)
        assert parse_search('"#include"') == (Term("#include", exact=True),)
