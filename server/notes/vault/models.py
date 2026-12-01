import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import Enum, StrEnum
from typing import Final

from notes.shared.callouts import CALLOUT_MARKER
from notes.shared.text import js_length, trim
from notes.vault.exceptions import (
    EditNotApplied,
    InvalidNote,
    LanguageNotSupported,
    TitleRequired,
)

TITLE_MAX: Final = 300

# Where a note stands, when its writer says: a draft, ready, or kept for the
# record. None is a note nobody has said anything about.
STATUSES: Final = ("draft", "ready", "archived")
TAGS_MAX: Final = 20
TAG_LENGTH_MAX: Final = 40

# The languages a note, or a version of one, can be in: the interface's.
# The first is what a note is taken to be in when nothing says otherwise.
LANGUAGES: Final = ("en", "uk", "cs")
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
    # The version this is — its title, description, content and updated_at
    # are that version's — and the note's own: the language it was written
    # in, and every language it has a version in, the original's first.
    language: str = LANGUAGES[0]
    original_language: str = LANGUAGES[0]
    languages: tuple[str, ...] = (LANGUAGES[0],)
    # The note's, whatever the version: what it is about, across folders,
    # and where it stands.
    tags: tuple[str, ...] = ()
    status: str | None = None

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
    # Every language the note has a version in, the original's first.
    languages: tuple[str, ...] = (LANGUAGES[0],)
    tags: tuple[str, ...] = ()
    status: str | None = None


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
class Backlink:
    """A note that links to another: a row of the "Linked from" list under
    it. `context` is the line or sentence the link is in, as plain text, and
    `link` where the link's own words are in it — `context[start:end]`.
    See vault/links.py for what counts as a link."""

    id: str
    slug: str
    title: str
    folder: str | None
    context: str
    link: tuple[int, int]


@dataclass(frozen=True)
class FileReach:
    """Who may read an uploaded image, by the notes that use it (files/,
    migration 000008). `viewer`: a note this viewer may read uses it — read
    as a note's page is, by its URL too, so whoever is shown a note shared by
    link is shown its pictures. `anyone`: a PUBLIC note uses it, so it is
    anybody's, a crawler's and a shared cache's."""

    viewer: bool
    anyone: bool


@dataclass(frozen=True)
class Criteria:
    """A list or search. `folder` takes the folder and everything under it;
    `limit` None means all of them (the prompts' folders view)."""

    search: str = ""
    folder: str = ""
    limit: int | None = 20
    offset: int = 0
    # The language the reader would rather read in: a note with a version in
    # it is listed by that version's title and text, any other by its own.
    language: str | None = None
    # Notes carrying every one of these tags, and in this status. A search's
    # own #tag and status: words add to these (search_filters).
    tags: tuple[str, ...] = ()
    status: str | None = None


@dataclass(frozen=True)
class NoteDraft:
    """A note about to be created, already cleaned by `draft_from`."""

    title: str
    content: str
    folder: str | None
    description: str | None
    visibility: Visibility
    is_shared: bool
    language: str = LANGUAGES[0]
    tags: tuple[str, ...] = ()
    status: str | None = None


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
    language: str | Unset = UNSET
    tags: tuple[str, ...] | Unset = UNSET
    status: str | Unset | None = UNSET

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
                ("language", self.language),
                # A list, which asyncpg writes as the column's text[].
                ("tags", list(self.tags) if isinstance(self.tags, tuple) else UNSET),
                ("status", self.status),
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
    language: str | None = None,
    tags: Sequence[str] = (),
    status: str | None = None,
) -> NoteDraft:
    """A new note's fields, cleaned.

    PUBLIC notes are shared by definition, so the flag is forced true for
    them regardless of what was sent — it can never disagree with the tier.
    A note created without a language — by an agent, say — is in whichever
    its text looks like.
    """
    cleaned_title = _title(title)
    return NoteDraft(
        title=cleaned_title,
        content=content,
        folder=_optional_text(folder, FOLDER_MAX, "folder"),
        description=_optional_text(description, DESCRIPTION_MAX, "description"),
        visibility=visibility,
        is_shared=True if visibility is Visibility.PUBLIC else is_shared,
        language=(
            language_of(language)
            if language is not None
            else guess_language(f"{cleaned_title} {content}")
        ),
        tags=tags_from(tags),
        status=status_of(status),
    )


def changes_from(
    *,
    title: str | Unset = UNSET,
    content: str | Unset = UNSET,
    folder: str | Unset | None = UNSET,
    description: str | Unset | None = UNSET,
    visibility: Visibility | Unset = UNSET,
    is_shared: bool | Unset = UNSET,
    language: str | Unset = UNSET,
    tags: Sequence[str] | Unset = UNSET,
    status: str | Unset | None = UNSET,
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
        language=UNSET if language is UNSET else language_of(language),
        tags=UNSET if isinstance(tags, Unset) else tags_from(tags),
        status=UNSET if isinstance(status, Unset) else status_of(status),
    )


# ── Tags and status ──────────────────────────────────────────────────────────

# A tag is a word or a few joined by - _ / . +: letters of any language,
# digits, and what names like c++, node.js or ddd/aggregates need.
_TAG: Final = re.compile(r"^[^\W_](?:[\w./+-]*[\w+])?$")


def tag_of(raw: str) -> str:
    """A tag as it is kept: without its #, lower-cased, inner spaces as -.
    "#DDD", "ddd" and " Ddd " are one tag."""
    tag = "-".join(raw.strip().lstrip("#").casefold().split())
    if not tag or len(tag) > TAG_LENGTH_MAX or not _TAG.match(tag):
        raise InvalidNote(
            f'"{raw}" is not a tag: letters, digits and - _ / . +,'
            f" at most {TAG_LENGTH_MAX} characters"
        )
    return tag


def tags_from(raw: Sequence[str]) -> tuple[str, ...]:
    """A note's tags, cleaned: each once, in the order given, at most
    TAGS_MAX."""
    tags: list[str] = []
    for item in raw:
        tag = tag_of(item)
        if tag not in tags:
            tags.append(tag)
    if len(tags) > TAGS_MAX:
        raise InvalidNote(f"a note has at most {TAGS_MAX} tags")
    return tuple(tags)


def status_of(value: str | None) -> str | None:
    if value is not None and value not in STATUSES:
        raise InvalidNote(f"status must be one of {', '.join(STATUSES)}, or null")
    return value


# What a search's words may say besides words: #tag for a tag the notes must
# carry, status:<one of STATUSES> for where they stand.
_STATUS_WORD: Final = "status:"


def search_filters(raw: str | None) -> tuple[tuple[str, ...], str | None]:
    """The tags and the status a search's words ask for. A word that looks
    like neither is left to parse_search; one that looks like a filter but
    is not a valid one is taken as a word, so nothing typed is lost."""
    tags: list[str] = []
    status: str | None = None
    for phrase, word in _TERMS.findall(raw or ""):
        if phrase:
            continue
        if word.startswith("#") and len(word) > 1:
            try:
                tag = tag_of(word)
            except InvalidNote:
                continue
            if tag not in tags:
                tags.append(tag)
        elif word.casefold().startswith(_STATUS_WORD):
            asked = word[len(_STATUS_WORD) :].casefold()
            if asked in STATUSES:
                status = asked
    return tuple(tags), status


def _is_filter(word: str) -> bool:
    tags, status = search_filters(word)
    return bool(tags) or status is not None


# ── Languages ────────────────────────────────────────────────────────────────

# Ukrainian's letters and Russian's ё, as the migration's SQL lists them.
_CYRILLIC: Final = re.compile(
    "[\u0410-\u044f\u0401\u0451\u0406\u0456\u0407\u0457\u0404\u0454\u0490\u0491]"
)
_LATIN: Final = re.compile(r"[A-Za-z]")
_CZECH: Final = re.compile(r"[ěščřžůťďňĚŠČŘŽŮŤĎŇ]")
GUESS_SAMPLE: Final = 20_000


def language_of(value: str) -> str:
    """A language a note can be in, or the refusal that names the ones it can."""
    if value not in LANGUAGES:
        raise LanguageNotSupported(
            f"language must be one of {', '.join(LANGUAGES)}"
        )
    return value


def guess_language(text: str) -> str:
    """The language a text looks like, among LANGUAGES: mostly Cyrillic is
    Ukrainian, Czech's own letters are Czech, anything else English. Code in a
    Ukrainian note is Latin, so Cyrillic needs only half as many letters.
    Migration 000004 applies the same rule, in SQL, to the notes it found."""
    sample = text[:GUESS_SAMPLE]
    cyrillic = len(_CYRILLIC.findall(sample))
    if cyrillic and cyrillic * 2 >= len(_LATIN.findall(sample)):
        return "uk"
    if len(_CZECH.findall(sample)) >= 3:
        return "cs"
    return LANGUAGES[0]


@dataclass(frozen=True)
class TranslationDraft:
    """A version of a note in another language, cleaned as a note's own
    fields are: the title required, folder-less — the folder is the note's."""

    language: str
    title: str
    content: str
    description: str | None


def translation_from(
    *, language: str, title: str, content: str = "", description: str | None = None
) -> TranslationDraft:
    return TranslationDraft(
        language=language_of(language),
        title=_title(title),
        content=content,
        description=_optional_text(description, DESCRIPTION_MAX, "description"),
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
        elif _is_filter(word):
            continue  # #tag and status: are filters, not words (search_filters)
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


# What marks a block out and is never read as words: a callout's `[!TYPE]`
# after its quote's `>`, the `$$` around a formula, a footnote's `[^label]`
# and its definition's `[^label]:`. A snippet leaves them out, as the client
# leaves out a heading's `#` and a quote's `>` when it shows one.
_UNREAD: Final = re.compile(
    rf"(>[ \t]*){CALLOUT_MARKER}[ \t]*|\[\^[^\s\[\]]+\](?::[ \t]*)?|(?<!\\)\$\$"
)


def readable(content: str) -> str:
    """A note's text without the markers of its callouts, display math and
    footnotes."""
    return _UNREAD.sub(lambda found: found[1] or "", content)


def _first(content: str, text: str) -> int:
    return content.lower().find(text.lower())


# A picture is no words a list or a search result can show: Markdown's
# `![alt](src)` — an upload's /api/files/<id>, an address, or a pasted
# data: URI — and any data: URI left over, in an <img> say. Base64 cut to a
# snippet's length would be all a reader saw of a note that starts with one.
_PICTURE: Final = re.compile(r"!\[[^\]\n]*\]\([^)\s]*(?:\s+\"[^\"\n]*\")?\s*\)")
_DATA_URI: Final = re.compile(r"data:[^;,\s)]*;base64,[A-Za-z0-9+/=]*")


def without_pictures(content: str) -> str:
    """The text with its pictures taken out — what a snippet or an excerpt
    is cut from."""
    return _DATA_URI.sub("", _PICTURE.sub("", content))


def make_snippet(content: str, search: str | None = None) -> str | None:
    """The line shown under a title in a list or a search result.

    Search-aware: a window of forty characters either side of the first match
    of any of the search's terms, else the first hundred and twenty. Read
    without its pictures (`without_pictures`) and without the markers no
    reader sees (`readable`). None for an empty note, and for one that is
    only pictures and markers.
    """
    content = readable(without_pictures(content))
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
    Pictures are left out, as from the snippet.
    """
    content = readable(without_pictures(content))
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


# ── History ──────────────────────────────────────────────────────────────────

# How much of a version's history is kept (repositories._keep_revision): the
# newest REVISIONS_KEPT states, fewer when they are large. Past
# REVISION_CHARACTERS_KEPT characters, counted from the newest, the older
# states go — but the newest REVISIONS_ALWAYS_KEPT stay whatever their size.
# A note with images pasted in as data URIs is megabytes a state, and a
# hundred of those would be most of the database.
REVISIONS_KEPT: Final = 100
REVISIONS_ALWAYS_KEPT: Final = 10
REVISION_CHARACTERS_KEPT: Final = 20_000_000


# A heading's fold marker, and the blanks before it: what the note view writes
# when a section is folded or opened (client lib/markdown-source.ts). It is
# kept in the text but is the view's state, never shown.
_FOLD_MARKER: Final = re.compile(r"[ \t]*<!--\s*collapsed\s*-->")


def unfolded(content: str) -> str:
    """The text as a reader reads it, whichever sections are folded: what a
    revision is compared by. Folding or opening a section saves the note, and
    a history of clicks on headings would push out the changes worth going
    back to. repositories._STATE_OF says the same in SQL."""
    return _FOLD_MARKER.sub("", content)


@dataclass(frozen=True)
class RevisionSummary:
    """A state of one version of a note that a change replaced: a row of the
    version's history, without its text.

    `original` says whose state it is — the note as written, or its version
    in `language`. `created_at` is when the change that replaced it was made,
    `author_id` who made it (`author` their name, where the vault knows it),
    and `token` the name of the API token it came through — None when it was
    made in the app. `size` is the text's length, in characters.
    """

    id: int
    note_id: str
    language: str
    original: bool
    created_at: datetime
    author_id: str
    author: str | None
    token: str | None
    title: str
    size: int

    @property
    def via(self) -> str:
        """How the change was made: "web" in the app, "token" through an API
        token (MCP, ai-chat)."""
        return "web" if self.token is None else "token"


@dataclass(frozen=True)
class Revision(RevisionSummary):
    """A kept state in full: what a restore writes back.

    The folder, tags, status, visibility and sharing are the note's, kept
    with a state of the note as written; a version in another language has
    none of its own, and they are None there.
    """

    description: str | None
    content: str
    folder: str | None = None
    tags: tuple[str, ...] | None = None
    status: str | None = None
    visibility: Visibility | None = None
    is_shared: bool | None = None


@dataclass(frozen=True)
class TextEdit:
    """One exact replacement in a note's text: `old_text`, found once, becomes
    `new_text`."""

    old_text: str
    new_text: str


def _occurrences(text: str, part: str) -> int:
    """How many places `part` starts in `text`, overlapping ones included:
    "aa" is in "aaa" twice, and which of the two an edit meant is not said."""
    count = 0
    at = text.find(part)
    while at >= 0:
        count += 1
        at = text.find(part, at + 1)
    return count


def apply_edits(content: str, edits: Sequence[TextEdit]) -> str:
    """The text with every edit made, in order, each to the text as the ones
    before it left it.

    All or nothing, as a code editor's replace: an edit whose old_text is not
    there exactly once raises EditNotApplied, naming it and how often it was
    found, and none of them is made.
    """
    total = len(edits)
    for number, edit in enumerate(edits, 1):
        which = f"edit {number} of {total}" if total > 1 else "the edit"
        if not edit.old_text:
            raise EditNotApplied(f"{which}: old_text is empty")
        found = _occurrences(content, edit.old_text)
        if found == 0:
            raise EditNotApplied(
                f"{which}: old_text was not found. It must match the text"
                " exactly, white space and line breaks included; read the"
                " note again with get_note. Nothing was changed."
            )
        if found > 1:
            raise EditNotApplied(
                f"{which}: old_text was found {found} times. Include more of"
                " the text around it so that it matches once. Nothing was"
                " changed."
            )
        content = content.replace(edit.old_text, edit.new_text, 1)
    return content
