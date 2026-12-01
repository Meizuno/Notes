"""What counts as a link from one note to another, and the words shown around
it in the "Linked from" list (vault/links.py)."""

import pytest

from notes.vault.links import (
    CONTEXT_MAX,
    first_context,
    in_title_order,
    link_context,
)
from notes.vault.models import Backlink

SLUG = "ddd"
ID = "4f1c2a8e-0b6d-4c1e-9a7f-2d3b5c6e7f80"


def _marked(content: str) -> str | None:
    """The context with the link's own words between « and », or None when
    the text does not link to the note."""
    found = link_context(content, SLUG, ID)
    if found is None:
        return None
    text = found.text
    return f"{text[: found.start]}«{text[found.start : found.end]}»{text[found.end :]}"


class TestWhatCountsAsALink:
    @pytest.mark.parametrize(
        ("content", "shown"),
        [
            ("See [the overview](/ddd) first.", "See «the overview» first."),
            ("[part](/ddd#bounded-contexts)", "«part»"),
            ("[in Czech](/ddd?lang=cs)", "«in Czech»"),
            ("[slash](/ddd/)", "«slash»"),
            ("[angled](</ddd>)", "«angled»"),
            ('[titled](/ddd "Domain-driven design")', "«titled»"),
            ("[spaced]( /ddd )", "«spaced»"),
            # Legacy links: the note's id, in any case, and the old /notes/ path.
            (f"[by id](/{ID})", "«by id»"),
            (f"[shouting](/{ID.upper()}#x)", "«shouting»"),
            (f"[old](/notes/{ID})", "«old»"),
            ("[old slug](/notes/ddd)", "«old slug»"),
            # Reference links: the definition makes the link, the use is shown.
            ("Read [the book][ref] now.\n\n[ref]: /ddd", "Read «the book» now."),
            ("Read [DDD][] now.\n\n[ddd]: /ddd", "Read «DDD» now."),
            ('Read [DDD] now.\n\n[DDD]: </ddd> "t"', "Read «DDD» now."),
            ("[Domain  Driven][x]\n\n[X]:\n  /ddd", "«Domain Driven»"),
            ("[DDD]: /ddd", "«DDD»"),  # defined, never used
            # HTML.
            ('Go <a href="/ddd">there</a> now.', "Go «there» now."),
            ("<A class=\"x\" HREF='/ddd#y'>up</A>", "«up»"),
            ("<a href=/ddd>bare</a>", "«bare»"),
            # Brackets inside the text, and an image as the text: no words to
            # mark, and no double space where they would have been.
            ("[see [this]](/ddd)", "«see [this]»"),
            ("a [![diagram](/img.png)](/ddd) b", "a «»b"),
        ],
    )
    def test_every_form_of_link(self, content, shown):
        assert _marked(content) == shown

    @pytest.mark.parametrize(
        "content",
        [
            # Another note whose slug begins with this one's.
            "[overview](/ddd-overview)",
            "[two](/ddd2)",
            "[deeper](/ddd/part)",
            # The slug as written; slugs are lower-case and found exactly.
            "[shouting](/DDD)",
            # Not this app's path.
            "[nested](/other/ddd)",
            "[elsewhere](https://example.com/ddd)",
            "[relative](ddd)",
            "[other host](//ddd)",
            # Not a link.
            "the /ddd page",
            "![an image](/ddd)",
            r"\[escaped](/ddd)",
            "[unclosed](/ddd",
            "[^1]: /ddd",
        ],
    )
    def test_what_is_not_a_link_to_it(self, content):
        assert _marked(content) is None

    @pytest.mark.parametrize(
        "content",
        [
            "Write `[x](/ddd)` to link it.",
            "A span of two: ``a ` [x](/ddd) ``.",
            "```md\n[x](/ddd)\n```",
            "~~~~\n[x](/ddd)\n~~~\n~~~~",
            "> ```\n> [x](/ddd)\n> ```",
            "- item\n\n  ```\n  [x](/ddd)\n  ```",
            "```\nnever closed\n[x](/ddd)",
            "<!-- [x](/ddd) -->",
            '```\n<a href="/ddd">x</a>\n```',
            "```\n[ref]: /ddd\n```",
        ],
    )
    def test_code_is_not_a_link(self, content):
        assert _marked(content) is None

    def test_a_link_after_code_counts(self):
        content = "Write `[x](/ddd)`, or [the real one](/ddd)."
        assert _marked(content) == "Write [x](/ddd), or «the real one»."

    def test_a_lone_backtick_hides_nothing(self):
        assert _marked("a ` stray\n\nthen [x](/ddd)") == "then «x»"
        assert _marked("`open\n\n[x](/ddd) `close`") == "«x» close"

    def test_an_info_string_with_a_backtick_is_no_fence(self):
        assert _marked("```a`b```\n[x](/ddd)") == "a`b «x»"

    def test_a_link_in_a_footnote_counts_and_reads_as_the_footnote(self):
        content = "A claim.[^1]\n\n[^1]: See [the book](/ddd) for more."
        assert _marked(content) == "See «the book» for more."
        # On a line its definition carries on, and after another definition.
        content = "x[^1][^2]\n\n[^1]: Other.\n[^2]: First line,\n    then [it](/ddd)."
        assert _marked(content) == "First line, then «it»."

    def test_a_link_in_a_callout_reads_without_its_marker(self):
        assert _marked("> [!TIP] Read [DDD](/ddd) first\n> Body.") == (
            "Read «DDD» first"
        )
        assert _marked("> [!note]-\n> See [DDD](/ddd).") == "See «DDD»."

    def test_the_first_link_is_shown(self):
        assert _marked("[one](/ddd) and [two](/ddd)") == "«one» and two"
        assert _marked('<a href="/ddd">one</a> [two](/ddd)') == "«one» two"


class TestTheContext:
    @pytest.mark.parametrize(
        ("content", "shown"),
        [
            (
                "- [ ] **Read** the [*DDD* book](/ddd) — `chapter_2`, ~~soon~~",
                "Read the «DDD book» — chapter_2, soon",
            ),
            ("## About [DDD](/ddd) ##", "About «DDD» ##"),
            ("> As [Evans](/ddd) wrote", "As «Evans» wrote"),
            ("1. First [step](/ddd)", "First «step»"),
            ("| [DDD](/ddd) | Domain-driven design |", "«DDD» · Domain-driven design"),
            (
                "[A](/a), [DDD](/ddd), <b>bold</b> and ![x](/i.png) [^1]",
                "A, «DDD», bold and",
            ),
            ("Q&amp;A on [it](/ddd) \\*here\\*", "Q&A on «it» *here*"),
            ("<a href='/ddd'><em>emphasis</em> inside</a>", "«emphasis inside»"),
        ],
    )
    def test_markdown_becomes_the_words_it_shows(self, content, shown):
        assert _marked(content) == shown

    def test_a_wrapped_paragraph_is_read_whole(self):
        content = "Intro.\n\nThe first line of a\nparagraph with [DDD](/ddd)\nwraps."
        assert _marked(content) == "The first line of a paragraph with «DDD» wraps."

    def test_list_items_are_not_joined(self):
        content = "- one\n- two [DDD](/ddd)\n  continued\n- three"
        assert _marked(content) == "two «DDD» continued"

    def test_a_heading_is_its_own_line(self):
        assert _marked("# Title\n[DDD](/ddd) below\n") == "«DDD» below"
        assert _marked("## See [DDD](/ddd)\nThe text.") == "See «DDD»"

    def test_a_long_line_narrows_to_the_sentence(self):
        content = (
            "The vault began as a list of links, and it grew from there into "
            "something larger. Read [the overview](/ddd) before anything else! "
            "Then come back here and carry on with the other notes in the folder."
        )
        assert _marked(content) == "Read «the overview» before anything else!"

    def test_a_long_sentence_is_cut_around_the_link(self):
        words = " ".join(f"word{n}" for n in range(60))
        found = link_context(f"{words} [the link](/ddd) {words}", SLUG, ID)
        assert found is not None
        assert len(found.text) <= CONTEXT_MAX
        assert found.text[found.start : found.end] == "the link"
        assert found.text.startswith("…word")
        assert found.text.endswith("…")
        assert " word59 the link word0 " in found.text

    def test_link_words_longer_than_the_context_are_cut(self):
        found = link_context(f"[{'long ' * 60}](/ddd)", SLUG, ID)
        assert found is not None
        assert (found.start, found.end) == (0, len(found.text))
        assert len(found.text) <= CONTEXT_MAX
        assert found.text.endswith("long…")


class TestAcrossVersions:
    def test_the_first_version_that_links(self):
        found = first_context(["no link here", "[Ukrainian](/ddd)"], SLUG, ID)
        assert found is not None
        assert found.text == "Ukrainian"
        assert first_context(["none", "`[x](/ddd)`"], SLUG, ID) is None


def test_backlinks_are_in_title_order_case_aside():
    def found(note_id: str, title: str) -> Backlink:
        return Backlink(note_id, note_id, title, None, "", (0, 0))

    ordered = in_title_order(
        [found("3", "beta"), found("2", "Alpha"), found("1", "alpha"), found("4", "Ґа")]
    )
    assert [b.id for b in ordered] == ["1", "2", "3", "4"]
