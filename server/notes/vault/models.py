import re
from dataclasses import dataclass
from datetime import datetime
from enum import Enum, StrEnum
from typing import Final

from notes.shared.text import js_length, trim
from notes.vault.exceptions import InvalidNote, TitleRequired

TITLE_MAX: Final = 300
FOLDER_MAX: Final = 500
DESCRIPTION_MAX: Final = 500


class Visibility(StrEnum):
    """Who may READ a note. Writes always need a signed-in user.

    PUBLIC — anyone, anonymous visitors included. PROTECTED — any signed-in
    user (the default: the shared-workspace baseline). PRIVATE — only the
    creator, matched against the note's user_id.
    """

    PRIVATE = "PRIVATE"
    PROTECTED = "PROTECTED"
    PUBLIC = "PUBLIC"


@dataclass(kw_only=True)
class Note:
    """A note as one is read: the wire `Note` plus created_at.

    `user_id` is deliberately absent — no reader is ever told who wrote a
    note, as the Nuxt app's projection never did.
    """

    id: str
    slug: str
    title: str
    folder: str | None
    description: str | None
    content: str
    visibility: Visibility
    is_shared: bool
    created_at: datetime
    updated_at: datetime

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, Note):
            return NotImplemented
        return self.id == other.id

    def __hash__(self) -> int:
        return hash(self.id)


@dataclass(frozen=True)
class NoteListItem:
    """A row of a list or search: carries `content` so a caller can derive a
    snippet and hasContent, and `visibility` for MCP."""

    id: str
    slug: str
    title: str
    folder: str | None
    content: str
    visibility: Visibility
    updated_at: datetime


@dataclass(frozen=True)
class NoteSummary:
    """The cheap projection the tree, the graph and the sitemap read."""

    id: str
    slug: str
    title: str
    folder: str | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True)
class NotePage:
    items: list[NoteListItem]
    total: int


@dataclass(frozen=True)
class Criteria:
    """A list or search. `folder` takes the folder and everything under it;
    `limit` None means all of them (the prompts' folders view)."""

    search: str = ""
    folder: str = ""
    limit: int | None = 20
    offset: int = 0


@dataclass(frozen=True)
class NoteDraft:
    """A note about to be created, already cleaned by `draft_from`."""

    title: str
    content: str
    folder: str | None
    description: str | None
    visibility: Visibility
    is_shared: bool


class Unset(Enum):
    UNSET = "unset"


# "Leave this field as it is." Distinct from None, which for folder and
# description means "clear it".
UNSET: Final = Unset.UNSET


@dataclass(frozen=True)
class NoteChanges:
    """A partial update: only the fields that are not UNSET are written."""

    title: str | Unset = UNSET
    content: str | Unset = UNSET
    folder: str | Unset | None = UNSET
    description: str | Unset | None = UNSET
    visibility: Visibility | Unset = UNSET
    is_shared: bool | Unset = UNSET

    def written(self) -> dict[str, object]:
        """The fields this update writes, by column name."""
        return {
            name: value
            for name, value in (
                ("title", self.title),
                ("content", self.content),
                ("folder", self.folder),
                ("description", self.description),
                ("visibility", self.visibility),
                ("is_shared", self.is_shared),
            )
            if value is not UNSET
        }


def _optional_text(value: str | None, limit: int, field: str) -> str | None:
    """Trimmed; empty or whitespace collapses to None."""
    if value is None:
        return None
    cleaned = trim(value)
    if js_length(cleaned) > limit:
        raise InvalidNote(f"{field} must be at most {limit} characters")
    return cleaned or None


def _title(value: str) -> str:
    cleaned = trim(value)
    if not cleaned:
        raise TitleRequired("Title is required")
    if js_length(cleaned) > TITLE_MAX:
        raise InvalidNote(f"title must be at most {TITLE_MAX} characters")
    return cleaned


def draft_from(
    *,
    title: str,
    content: str = "",
    folder: str | None = None,
    description: str | None = None,
    visibility: Visibility = Visibility.PROTECTED,
    is_shared: bool = False,
) -> NoteDraft:
    """A new note's fields, cleaned.

    PUBLIC notes are shared by definition, so the flag is forced true for
    them regardless of what was sent — it can never disagree with the tier.
    """
    return NoteDraft(
        title=_title(title),
        content=content,
        folder=_optional_text(folder, FOLDER_MAX, "folder"),
        description=_optional_text(description, DESCRIPTION_MAX, "description"),
        visibility=visibility,
        is_shared=True if visibility is Visibility.PUBLIC else is_shared,
    )


def changes_from(
    *,
    title: str | Unset = UNSET,
    content: str | Unset = UNSET,
    folder: str | Unset | None = UNSET,
    description: str | Unset | None = UNSET,
    visibility: Visibility | Unset = UNSET,
    is_shared: bool | Unset = UNSET,
) -> NoteChanges:
    """The Nuxt app's buildNoteUpdateData: only what was given is written;
    the title is trimmed; folder and description collapse empty to None; and
    a change to PUBLIC forces is_shared true, whatever (or whether) a flag
    was sent with it."""
    shared: bool | Unset = True if visibility is Visibility.PUBLIC else is_shared
    return NoteChanges(
        title=UNSET if title is UNSET else _title(title),
        content=content,
        folder=UNSET
        if folder is UNSET
        else _optional_text(folder, FOLDER_MAX, "folder"),
        description=(
            UNSET
            if description is UNSET
            else _optional_text(description, DESCRIPTION_MAX, "description")
        ),
        visibility=visibility,
        is_shared=shared,
    )


# ── Search ───────────────────────────────────────────────────────────────────

SEARCH_TERMS_MAX: Final = 10

# Trimmed off a term's ends: what a sentence leaves on a word ("postgres,"
# "(index)" "end."), never what can be part of one — `c++`, `.net`, `#rust`.
_TERM_EDGES: Final = "\"'«»“”„\u2018\u2019`,;:!?()[]{}<>"

_TERMS: Final = re.compile(r'"([^"]*)"|(\S+)')


@dataclass(frozen=True)
class Term:
    """One thing a search looks for: a word, or text that must appear as
    written (`exact`).

    A word is letters and digits only, and finds every word it begins —
    "kube" finds "Kubernetes". Exact is a "quoted phrase", or a term with
    anything else in it (`user_id`, `node.js`, `c++`): those characters are
    the point of it, so it is matched as written, case aside.
    """

    text: str
    exact: bool


def parse_search(raw: str | None) -> tuple[Term, ...]:
    """The terms of a search: its words and its "quoted phrases".

    A quote left open is just a character. A term given twice, in any case,
    counts once; past SEARCH_TERMS_MAX the rest is ignored.
    """
    terms: list[Term] = []
    seen: set[tuple[str, bool]] = set()
    for phrase, word in _TERMS.findall(raw or ""):
        if phrase:
            term = Term(" ".join(phrase.split()), exact=True)
        else:
            text = word.strip(_TERM_EDGES).rstrip(".")
            term = Term(text, exact=not text.isalnum())
        key = (term.text.casefold(), term.exact)
        if not term.text or key in seen:
            continue
        seen.add(key)
        terms.append(term)
        if len(terms) == SEARCH_TERMS_MAX:
            break
    return tuple(terms)


SNIPPET_LENGTH: Final = 120
SNIPPET_CONTEXT: Final = 40
EXCERPTS_MAX: Final = 3
EXCERPT_CONTEXT: Final = 80


def _first(content: str, text: str) -> int:
    return content.lower().find(text.lower())


def make_snippet(content: str, search: str | None = None) -> str | None:
    """The line shown under a title in a list or a search result.

    Search-aware: a window of forty characters either side of the first match
    of any of the search's terms, else the first hundred and twenty. None for
    an empty note.
    """
    if not content:
        return None
    found = [
        (index, len(term.text))
        for term in parse_search(search)
        if (index := _first(content, term.text)) >= 0
    ]
    if found:
        index, length = min(found)
        start = max(0, index - SNIPPET_CONTEXT)
        end = min(len(content), index + length + SNIPPET_CONTEXT)
        return (
            ("…" if start > 0 else "")
            + content[start:end]
            + ("…" if end < len(content) else "")
        )
    return trim(content[:SNIPPET_LENGTH]) + (
        "…" if len(content) > SNIPPET_LENGTH else ""
    )


def make_excerpts(content: str, search: str | None = None) -> str | None:
    """What an agent is shown of a search result, to judge it by without
    reading the whole note: up to three excerpts, eighty characters either
    side of a term's first match, in the note's order and joined by " … ".

    A term whose first match is already inside an excerpt adds none. White
    space is folded, so an excerpt spends its length on words. With nothing
    matched — the term was in the title — it is the snippet: the beginning.
    """
    if not content:
        return None
    spans: list[tuple[int, int]] = []
    for term in parse_search(search):
        index = _first(content, term.text)
        if index < 0 or any(start <= index < end for start, end in spans):
            continue
        spans.append(
            (
                max(0, index - EXCERPT_CONTEXT),
                min(len(content), index + len(term.text) + EXCERPT_CONTEXT),
            )
        )
        if len(spans) == EXCERPTS_MAX:
            break
    if not spans:
        return make_snippet(content)
    merged: list[tuple[int, int]] = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return (
        ("…" if merged[0][0] > 0 else "")
        + " … ".join(" ".join(content[start:end].split()) for start, end in merged)
        + ("…" if merged[-1][1] < len(content) else "")
    )
