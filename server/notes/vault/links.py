"""Links between notes: whether a note's text links to another note, and the
words around the link — the "Linked from" list under a note.

A note lives at `/<slug>`; older links name it `/<uuid>`, and older still
`/notes/<key>`, which the server redirects. A link to it is a root-absolute
path the client follows inside the app (client/src/lib/prose.ts, `linkKind`),
written in any of the ways Markdown or HTML allow:

    [text](/slug)   [text](/slug#part)   [text](/slug?x)   [text](</slug> "t")
    [text][ref] … [ref]: /slug
    <a href="/slug">text</a>

The path must end where the note's key ends — at `#`, `?`, `)`, `>`, a quote,
white space or the end — so `/ddd` is not a link to `/ddd-overview`. The slug
is matched exactly, as the server finds a note by it; a UUID in any case, as
Postgres reads one.

A link in a footnote's text (`[^1]: See [text](/slug).`) is a link like any
other; the words shown around it are the footnote's, its `[^1]:` left out.

What a reader sees as code is not a link: a fenced block and a code span
are read as blank, and so is an HTML comment. An indented code block is not,
deliberately: four spaces in are just as often a nested list, and a link in
one is a link.

This is the rule, and it reads Markdown, which SQL cannot. The repository
finds the few texts worth reading through an index of the keys their links
point at (repositories.links_to, migration 000006), and only those are read
here.
"""

import html
import re
from bisect import bisect_right
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final

from notes.shared.callouts import CALLOUT_MARKER
from notes.vault.models import Backlink

# About how long a context may be, in characters, ellipses included.
CONTEXT_MAX: Final = 160

# A link's text: brackets may nest one level (`[see [this]](/x)`, an image in
# a link), and an escaped bracket is text.
_TEXT: Final = r"\[((?:\\.|[^\[\]\\]|\[(?:\\.|[^\[\]\\])*\])*)\]"
# What may follow the note's key for the path to be the note's: an optional
# trailing slash, then the end of the path.
_PATH_END: Final = r"/?(?=[#?)>\"'\s]|$)"
# The rest of an inline link after its path: more of the destination (`#x`,
# `?y`), an optional title, and the closing parenthesis — without which it
# is no link at all.
_INLINE_REST: Final = r"""[^\s)>]*>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)"""

_FENCE: Final = re.compile(r"^[ \t>]*(`{3,}|~{3,})(.*)$")
_TICKS: Final = re.compile(r"`+")
_BLANK_LINE: Final = re.compile(r"\n[ \t>]*\n")
_COMMENT: Final = re.compile(r"<!--.*?(?:-->|\Z)", re.DOTALL)
_CLOSING_A: Final = re.compile(r"</a\s*>", re.IGNORECASE)
_LINE: Final = re.compile(r"[^\n]+")


@dataclass(frozen=True)
class LinkContext:
    """The words around a link, as plain text, and where in them the link's
    own text is: `text[start:end]`."""

    text: str
    start: int
    end: int


@dataclass(frozen=True)
class _Link:
    # The whole construct, `[text](/slug)`, and the link text inside it.
    start: int
    end: int
    text_start: int
    text_end: int

    @classmethod
    def of(cls, match: re.Match[str]) -> "_Link":
        """A match whose first group is the link's text."""
        return cls(match.start(), match.end(), match.start(1), match.end(1))


# ── Finding the link ─────────────────────────────────────────────────────────


def _path(slug: str, note_id: str) -> str:
    return rf"/(?:notes/)?(?:{re.escape(slug)}|(?i:{re.escape(note_id)})){_PATH_END}"


def _blank(text: str, spans: list[tuple[int, int]]) -> str:
    """`text` with each of the (sorted, disjoint) spans blanked — its lines
    kept, so every offset and line start stays where it was."""
    if not spans:
        return text
    pieces: list[str] = []
    last = 0
    for start, end in spans:
        pieces.append(text[last:start])
        pieces.append(_LINE.sub(lambda line: " " * len(line[0]), text[start:end]))
        last = end
    pieces.append(text[last:])
    return "".join(pieces)


def _opening_fence(line: str) -> re.Match[str] | None:
    fence = _FENCE.match(line.rstrip("\r\n"))
    # A backtick fence's info string may not hold a backtick; such a line is
    # an inline code span, not a fence.
    if fence and fence[1][0] == "`" and "`" in fence[2]:
        return None
    return fence


def _fences(text: str) -> list[tuple[int, int]]:
    offset = 0
    opened: tuple[str, int, int] | None = None  # the fence's mark, length, start
    found: list[tuple[int, int]] = []
    for line in text.splitlines(keepends=True):
        if opened is None:
            if fence := _opening_fence(line):
                opened = (fence[1][0], len(fence[1]), offset)
        elif (
            (fence := _FENCE.match(line.rstrip("\r\n")))
            and fence[1][0] == opened[0]
            and len(fence[1]) >= opened[1]
            and not fence[2].strip()
        ):
            found.append((opened[2], offset + len(line)))
            opened = None
        offset += len(line)
    if opened is not None:  # a fence left open runs to the end
        found.append((opened[2], len(text)))
    return found


def _code_spans(text: str) -> list[tuple[int, int]]:
    """A run of backticks and the next run of the same length, within one
    paragraph. A run never closed is just backticks."""
    paragraph_ends = [blank.start() for blank in _BLANK_LINE.finditer(text)]
    found: list[tuple[int, int]] = []
    position = 0
    while run := _TICKS.search(text, position):
        position = run.end()
        if run.start() and text[run.start() - 1] == "\\":
            continue
        ends = bisect_right(paragraph_ends, run.end())
        limit = paragraph_ends[ends] if ends < len(paragraph_ends) else len(text)
        closer = re.compile(rf"(?<!`){run[0]}(?!`)").search(text, run.end(), limit)
        if closer is not None:
            found.append((run.start(), closer.end()))
            position = closer.end()
    return found


def _without_code(text: str) -> str:
    """The text with what renders as code — fenced blocks, code spans — and
    HTML comments blanked out. In that order: a fence's backticks open no
    code span, and `<!--` in code opens no comment."""
    text = _blank(text, _fences(text))
    text = _blank(text, _code_spans(text))
    return _blank(text, [(c.start(), c.end()) for c in _COMMENT.finditer(text)])


def without_code(text: str) -> str:
    """The text with what renders as code blanked, every offset kept — for a
    reader outside this module that must leave code alone: the image
    extraction (scripts/extract_images.py) rewrites pictures, never an
    example of a data: URI in a code block."""
    return _without_code(text)


def _label_pattern(label: str) -> str:
    # Reference labels match case-insensitively, any run of white space as one.
    return r"(?i:\s*" + r"\s+".join(re.escape(word) for word in label.split()) + r"\s*)"


def _usage(text: str, label: str) -> _Link | None:
    """The first use of a reference definition's label: `[text][label]`,
    `[label][]` or `[label]`."""
    pattern = _label_pattern(label)
    found = [
        _Link.of(m)
        for m in (
            re.search(rf"(?<![!\\]){_TEXT}\[{pattern}\]", text),
            re.search(rf"(?<![!\\\]])\[({pattern})\]\[\]", text),
            re.search(rf"(?<![!\\\]])\[({pattern})\](?![\[(:])", text),
        )
        if m is not None
    ]
    return min(found, key=lambda link: link.start, default=None)


def _first_link(content: str, slug: str, note_id: str) -> _Link | None:
    text = _without_code(content)
    path = _path(slug, note_id)
    found: list[_Link] = []

    inline = re.search(rf"(?<![!\\]){_TEXT}\(\s*<?{path}{_INLINE_REST}", text)
    if inline:
        found.append(_Link.of(inline))

    anchor = re.search(rf"(?i:<a\s(?:[^>]*?\s)?href\s*=\s*[\"']?){path}", text)
    if anchor:
        opened = text.find(">", anchor.end())
        closed = _CLOSING_A.search(text, max(opened, 0))
        if opened >= 0 and closed:
            text_start, text_end = opened + 1, closed.start()
            found.append(_Link(anchor.start(), closed.end(), text_start, text_end))
        else:
            end = opened + 1 if opened >= 0 else anchor.end()
            found.append(_Link(anchor.start(), end, end, end))

    # `[^1]: …` is a footnote's text, not a link.
    for definition in re.finditer(
        rf"^[ \t>]*\[(?!\^)((?:\\.|[^\[\]\\])+)\]:\s*<?{path}.*$", text, re.MULTILINE
    ):
        found.append(_usage(text, definition[1]) or _Link.of(definition))

    return min(found, key=lambda link: link.start, default=None)


def _mentions(content: str, slug: str, note_id: str) -> bool:
    """Whether the note's path is anywhere in the text: the cheap test before
    reading it as Markdown."""
    return f"/{slug}" in content or f"/{note_id.lower()}" in content.lower()


# ── The words around it ──────────────────────────────────────────────────────

# What a line of Markdown starts with that is not words: a quote (and a
# callout's [!TYPE] after it), a list item, a task box, a heading, a
# footnote's [^label]: before its text.
_FOOTNOTE: Final = r"\[\^[^\s\[\]]+\]:"
_MARKER: Final = re.compile(
    rf"[ \t]*(?:>(?:[ \t]*{CALLOUT_MARKER})?|[-*+](?=[ \t])|\d{{1,9}}[.)](?=[ \t])"
    rf"|\[[ xX]\](?=[ \t])|{_FOOTNOTE}|#{{1,6}}(?=[ \t]|$))[ \t]*"
)
_STARTS_BLOCK: Final = re.compile(
    rf"[ \t]*(?:[>|]|[-*+][ \t]|\d{{1,9}}[.)][ \t]|#|{_FOOTNOTE})"
)
_TABLE_ROW: Final = re.compile(r"[ \t]*\|")

_CODE_SPAN: Final = re.compile(r"(`+)(.+?)(?<!`)\1(?!`)", re.DOTALL)
_INLINE_MARKUP: Final = (
    (_COMMENT, ""),
    (re.compile(r"!\[[^\]]*\]\([^)]*\)"), ""),  # images are not words
    (re.compile(r"\[([^\]]*)\]\([^)]*\)"), r"\1"),  # [text](url)
    (re.compile(r"\[([^\]]*)\]\[[^\]]*\]"), r"\1"),  # [text][ref]
    (re.compile(r"\[\^[^\]]*\]"), ""),  # footnote references
    (re.compile(r"<((?:https?|mailto):[^>\s]+)>", re.IGNORECASE), r"\1"),
    (re.compile(r"</?[A-Za-z][^>]*>"), ""),  # HTML tags, their text kept
    (re.compile(r"(?<!\\)(?:\*+|~+)"), ""),  # emphasis; `_` is as often a word's
    (re.compile(r"\\([!-/:-@\[-`{-~])"), r"\1"),  # backslash escapes
)
_SPACES: Final = re.compile(r"\s+")
_SENTENCE_END: Final = re.compile(r"[.!?\u2026][\"')\]\u00bb\u201d]*\s+")
_ELLIPSIS: Final = "\u2026"


def _plain(markdown: str) -> str:
    """Inline Markdown as the words it shows; code spans as their code."""
    words: list[str] = []
    last = 0

    def strip(piece: str) -> str:
        for pattern, replacement in _INLINE_MARKUP:
            piece = pattern.sub(replacement, piece)
        return html.unescape(piece)

    for code in _CODE_SPAN.finditer(markdown):
        words.append(strip(markdown[last : code.start()]))
        words.append(code[2])
        last = code.end()
    words.append(strip(markdown[last:]))
    return _SPACES.sub(" ", "".join(words))


def _block(content: str, start: int, end: int) -> tuple[int, int]:
    """The lines a link reads in: its own, and those of its paragraph or list
    item that wrap onto the lines around it."""
    lines = content.split("\n")
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line) + 1)
    first = bisect_right(offsets, start) - 1
    last = bisect_right(offsets, max(end - 1, start)) - 1

    def standalone(line: str) -> bool:
        # A heading or a table row is a block of one line.
        return bool(re.match(r"[ \t]*(?:#|\|)", line))

    if not standalone(lines[first]):
        while (
            first > 0
            and not _STARTS_BLOCK.match(lines[first])
            and lines[first - 1].strip()
            and not standalone(lines[first - 1])
            and not _opening_fence(lines[first - 1])
        ):
            first -= 1
        while (
            last + 1 < len(lines)
            and lines[last + 1].strip()
            and not _STARTS_BLOCK.match(lines[last + 1])
            and not _opening_fence(lines[last + 1])
        ):
            last += 1
    return offsets[first], offsets[last] + len(lines[last])


def _tail(text: str, room: int) -> str:
    """The end of `text` in at most `room` characters, from the start of a
    word, after an ellipsis."""
    if len(text) <= room:
        return text
    cut = text[len(text) - room + 1 :]
    space = cut.find(" ")
    if 0 <= space < len(cut) - 1:
        cut = cut[space:]
    return _ELLIPSIS + cut.lstrip()


def _head(text: str, room: int) -> str:
    """The start of `text` in at most `room` characters, to the end of a
    word, before an ellipsis."""
    if len(text) <= room:
        return text
    cut = text[: room - 1]
    space = cut.rfind(" ")
    if space > 0:
        cut = cut[:space]
    return cut.rstrip() + _ELLIPSIS


def _context(content: str, link: _Link) -> LinkContext:
    """The line or sentence a link is in, as plain text, at most about
    CONTEXT_MAX characters, the link's own words kept whole when they fit."""
    first, last = _block(content, link.start, link.end)
    lead = content[first : link.start]
    while marker := _MARKER.match(lead):
        lead = lead[marker.end() :]
    table = bool(_TABLE_ROW.match(content[first:last]))
    before = _plain(lead)
    words = _plain(content[link.text_start : link.text_end]).strip()
    after = _plain(content[link.end : last])
    if table:
        # A table row reads as its cells, one after another.
        before = re.sub(r"\s*\|\s*", " \u00b7 ", before.lstrip().removeprefix("|"))
        after = re.sub(r"\s*\|\s*", " \u00b7 ", after.rstrip().removesuffix("|"))
    before, after = before.lstrip(), after.rstrip()
    if not words and before.endswith(" ") and after.startswith(" "):
        after = after[1:]

    if len(before) + len(words) + len(after) > CONTEXT_MAX:
        # Too long for a line under a title: the sentence the link is in.
        ends = list(_SENTENCE_END.finditer(before))
        if ends:
            before = before[ends[-1].end() :]
        end = _SENTENCE_END.search(after)
        if end:
            after = after[: end.end()].rstrip()
    if len(words) >= CONTEXT_MAX:
        words, before, after = _head(words, CONTEXT_MAX), "", ""
    room = CONTEXT_MAX - len(words)
    if len(before) + len(after) > room:
        # Still too long: as much on either side as fits, the link between.
        share = max(room // 2, room - len(after))
        before = _tail(before, min(share, len(before)))
        after = _head(after, room - len(before))
    return LinkContext(before + words + after, len(before), len(before) + len(words))


# ── Together ─────────────────────────────────────────────────────────────────


def link_context(content: str, slug: str, note_id: str) -> LinkContext | None:
    """Where a note's text first links to the note at `/<slug>` (or its id),
    and the words around it; None when it does not link to it at all."""
    if not _mentions(content, slug, note_id):
        return None
    link = _first_link(content, slug, note_id)
    return None if link is None else _context(content, link)


def first_context(
    versions: Iterable[str], slug: str, note_id: str
) -> LinkContext | None:
    """The first of a note's versions, in the order given, that links to the
    note — the words around its link."""
    for content in versions:
        found = link_context(content, slug, note_id)
        if found is not None:
            return found
    return None


def in_title_order(backlinks: Iterable[Backlink]) -> list[Backlink]:
    """By title as a reader looks one up — case aside — then by id, so the
    order never depends on which version a row was read from."""
    return sorted(backlinks, key=lambda found: (found.title.casefold(), found.id))
