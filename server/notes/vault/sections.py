"""A note's sections, found as the client finds them — what MCP reads one of,
replaces, or adds to the end of.

A section is a heading and everything under it, up to the next heading of
its level or higher: what folds under the heading in the note view
(client/src/lib/markdown-sections.ts), and what `/<slug>#anchor` jumps to.

- **The headings** are the ones client/src/lib/markdown-source.ts finds
  (`iterHeadings`), which numbers the fold markers: a line starting with one
  to six `#` and a space, outside ``` fences, its `<!-- collapsed -->`
  marker aside.
- **The anchor** is the one client/src/lib/markdown.ts gives the heading
  (`slugify`, `assignHeadingIds`), as the writing guide says it: the words a
  reader sees, in lower case, punctuation dropped, each space a `-`; the
  second heading with the same anchor gets `-1`, the third `-2`.

A section is asked for by its anchor (`event-sourcing`, `#event-sourcing`),
its heading's words in any case (`Event Sourcing`), or its line as written
(`## Event Sourcing`).
"""

import html
import re
import unicodedata
from collections.abc import Iterator
from dataclasses import dataclass
from typing import Final

from notes.shared.text import trim
from notes.vault.exceptions import SectionNotFound

_FENCE: Final = re.compile(r"^\s*```")
_HEADING: Final = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
_COLLAPSED: Final = re.compile(r"<!--\s*collapsed\s*-->")
# A closing run of #, which CommonMark drops from an ATX heading's words.
_CLOSING_HASHES: Final = re.compile(r"(?:^|\s+)#+\s*$")

# Inline Markdown as the words marked leaves in a heading (markdown.ts,
# plainText): raw HTML dropped, a link's or an image's text kept, code as
# its code, emphasis markers gone.
_INLINE: Final = (
    (re.compile(r"<!--.*?-->", re.DOTALL), ""),
    (re.compile(r"!\[([^\]]*)\]\([^)]*\)"), r"\1"),
    (re.compile(r"\[([^\]]*)\]\([^)]*\)"), r"\1"),
    (re.compile(r"\[([^\]]*)\]\[[^\]]*\]"), r"\1"),
    (re.compile(r"</?[A-Za-z][^>]*>"), ""),
    (re.compile(r"(`+)(.+?)\1"), r"\2"),
    (re.compile(r"(?<!\\)(?:\*+|~+)"), ""),
    # `_` is emphasis only at a word's edge; inside one (snake_case) it is
    # part of the word, as marked reads it.
    (re.compile(r"(?<![\w\\])_+(?=\w)|(?<=\w)_+(?!\w)"), ""),
    (re.compile(r"\\([!-/:-@\[-`{-~])"), r"\1"),
)

# How many anchors an error lists, so a note of a hundred sections does not
# answer a typo with all of them.
_LISTED: Final = 30

# A line that is a list item, or a row of a table: what more of the same
# continues without a blank line in between.
_LIST_ITEM: Final = re.compile(r"^\s*(?:[-*+]|\d{1,9}[.)])(?:\s|$)")
_TABLE_ROW: Final = re.compile(r"^\s*\|")


@dataclass(frozen=True)
class Heading:
    """A heading line: where it is, its level, the words a reader sees, and
    its anchor ("" when it has no words to make one of)."""

    line: int
    level: int
    text: str
    anchor: str


@dataclass(frozen=True)
class Section:
    """A heading and what is under it, as offsets into the text: `start` is
    the heading line's, `body` the first character after that line, and
    `end` where the next heading of its level or higher begins (or the
    text's end)."""

    heading: Heading
    start: int
    body: int
    end: int


def slugify(text: str) -> str:
    """markdown.ts's slugify: lower case, every character that is not a
    letter, a digit, a mark, white space, `_` or `-` dropped, and each white
    space a `-`."""
    kept = (
        char
        for char in trim(text).lower()
        if unicodedata.category(char)[0] in "LNM" or char.isspace() or char in "_-"
    )
    return "".join("-" if char.isspace() else char for char in kept)


def heading_text(raw: str) -> str:
    """A heading's words as the note view shows them: the fold marker, a
    closing run of #, and inline markup dropped; white space made single."""
    text = _CLOSING_HASHES.sub("", _COLLAPSED.sub("", raw))
    for pattern, replacement in _INLINE:
        text = pattern.sub(replacement, text)
    return " ".join(html.unescape(text).split())


def _lines(content: str) -> Iterator[tuple[int, int, str]]:
    """Each line, numbered, with the offset it starts at."""
    offset = 0
    for number, line in enumerate(content.split("\n")):
        yield number, offset, line
        offset += len(line) + 1


def _headings(content: str) -> list[tuple[Heading, int]]:
    """Every heading, with the offset its line starts at — markdown-source.ts's
    iterHeadings, anchors numbered as markdown.ts numbers them."""
    found: list[tuple[Heading, int]] = []
    seen: dict[str, int] = {}
    in_fence = False
    for number, offset, line in _lines(content):
        if _FENCE.match(line):
            in_fence = not in_fence
            continue
        match = None if in_fence else _HEADING.match(line)
        if match is None:
            continue
        text = heading_text(match[2])
        base = slugify(text)
        anchor = ""
        if base:
            count = seen.get(base, 0)
            seen[base] = count + 1
            anchor = f"{base}-{count}" if count else base
        found.append((Heading(number, len(match[1]), text, anchor), offset))
    return found


def headings(content: str) -> list[Heading]:
    """The note's headings, in order."""
    return [heading for heading, _ in _headings(content)]


def _named(heading: Heading, wanted: str) -> bool:
    asked = wanted.strip()
    anchor = asked.lstrip("#").strip()
    if heading.anchor and heading.anchor in (anchor, slugify(anchor)):
        return True
    words = heading_text(_HEADING.sub(r"\2", asked) if asked.startswith("#") else asked)
    return words.casefold() == heading.text.casefold()


def find_section(content: str, wanted: str) -> Section:
    """The section `wanted` names: by anchor, by its heading's words, or by
    its heading line. SectionNotFound when no section is called that — or
    more than one is, and only their anchors tell them apart."""
    found = _headings(content)
    named = [i for i, (heading, _) in enumerate(found) if _named(heading, wanted)]
    # "notes" is the first "Notes" heading's anchor as well as the words of
    # every one of them: as an anchor, it names one.
    anchor = wanted.strip().lstrip("#").strip()
    exact = [i for i in named if found[i][0].anchor == anchor]
    if len(named) > 1 and len(exact) == 1:
        named = exact
    if len(named) != 1:
        anchors = [heading.anchor for heading, _ in found if heading.anchor]
        listed = ", ".join(anchors[:_LISTED])
        if len(anchors) > _LISTED:
            listed += ", …"
        if not named:
            said = f"its sections are: {listed}" if anchors else "it has no headings"
            raise SectionNotFound(f'No section "{wanted}" in the note; {said}.')
        which = ", ".join(found[i][0].anchor for i in named)
        raise SectionNotFound(
            f'"{wanted}" names {len(named)} sections ({which}); ask for one by'
            " its anchor."
        )
    index = named[0]
    heading, start = found[index]
    end = len(content)
    for later, offset in found[index + 1 :]:
        if later.level <= heading.level:
            end = offset
            break
    line_end = content.find("\n", start)
    body = len(content) if line_end < 0 else line_end + 1
    return Section(heading, start, min(body, end), end)


def section_body(content: str, section: Section) -> str:
    """What is under the heading — its subsections included — without the
    blank lines around it."""
    return content[section.body : section.end].strip("\n")


def _heading_line(content: str, section: Section) -> str:
    return content[section.start : section.body].rstrip("\n")


def _joined(before: str, rest: str) -> str:
    """`before`, then the next heading (or the end) after a blank line."""
    return f"{before}\n\n{rest}" if rest else f"{before}\n"


def replace_section(content: str, wanted: str, body: str) -> str:
    """The text with the section's body — everything under its heading,
    subsections included — replaced by `body`. The heading line stays."""
    section = find_section(content, wanted)
    heading = _heading_line(content, section)
    new = body.strip("\n")
    before = f"{heading}\n\n{new}" if new else heading
    return content[: section.start] + _joined(before, content[section.end :])


def _separator(above: str, text: str) -> str:
    """What goes between the text so far and what is added: a line break
    when it continues a list or a table, a blank line — a block of its own —
    otherwise."""
    last = above.rstrip("\n").rsplit("\n", 1)[-1]
    first = text.split("\n", 1)[0]
    for kind in (_LIST_ITEM, _TABLE_ROW):
        if kind.match(last) and kind.match(first):
            return "\n"
    return "\n\n"


def append_text(content: str, text: str, wanted: str | None = None) -> str:
    """The text with `text` added at the end of the section `wanted` — after
    its subsections — or at the end of the note when no section is named.

    A list item added after a list item continues the list, a table row
    after a row the table; anything else becomes a block of its own.
    """
    added = text.strip("\n")
    if not added:
        return content
    if wanted is None:
        above = content.rstrip()
        return f"{above}{_separator(above, added)}{added}\n" if above else f"{added}\n"
    section = find_section(content, wanted)
    above = content[section.start : section.end].rstrip()
    joined = f"{above}{_separator(above, added)}{added}"
    if above == _heading_line(content, section).rstrip():
        joined = f"{above}\n\n{added}"
    return content[: section.start] + _joined(joined, content[section.end :])
