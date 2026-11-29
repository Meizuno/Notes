import re
from collections.abc import Sequence
from typing import Final

import asyncpg

from notes.vault.exceptions import SlugTaken
from notes.vault.models import (
    Criteria,
    Note,
    NoteChanges,
    NoteDraft,
    NoteListItem,
    NotePage,
    NoteSummary,
    Term,
    Visibility,
    parse_search,
)

# `id` is a uuid column, and comparing it with a slug that is not a UUID is an
# error in Postgres — so the id branch is only added when the key looks like
# one. A normal slug matches by slug alone.
_UUID: Final = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)

# The table is `timestamp(3) without time zone` holding UTC, as Prisma wrote
# it. Said explicitly rather than left to the column default, which would
# follow the session's time zone.
_NOW: Final = "(now() AT TIME ZONE 'UTC')"

_NOTE_COLUMNS: Final = (
    "id::text AS id, slug, title, folder, description, content,"
    " visibility::text AS visibility, is_shared, created_at, updated_at"
)
# A page of a list, read through the hits it was cut from (`n`).
_PAGE_COLUMNS: Final = (
    "n.id::text AS id, n.slug, n.title, n.folder, n.content,"
    " n.visibility::text AS visibility, n.updated_at"
)
_SUMMARY_COLUMNS: Final = "id::text AS id, slug, title, folder, created_at, updated_at"


class Params:
    """Positional parameters, and the `$n` placeholder for each one added."""

    def __init__(self) -> None:
        self.values: list[object] = []

    def add(self, value: object) -> str:
        self.values.append(value)
        return f"${len(self.values)}"


# ── The WHERE builder ────────────────────────────────────────────────────────
# The visibility rule lives here and nowhere else. Every statement below is
# built from `visible_to`, so HTTP, MCP and the prompts share one filter.


def visible_to(viewer: str | None, params: Params, *, by_link: bool = False) -> str:
    """Which notes a viewer may see.

        anonymous → PUBLIC only
        a user    → PUBLIC + PROTECTED + that user's OWN PRIVATE notes
        by_link   → also any is_shared note (single reads by URL only)

    Soft-deleted notes are nobody's. Another user's PRIVATE note can never
    match: the PRIVATE branch is keyed to the viewer.
    """
    if viewer is None:
        tier = ["visibility = 'PUBLIC'"]
    else:
        tier = [
            "visibility <> 'PRIVATE'",
            f"(visibility = 'PRIVATE' AND user_id = {params.add(viewer)})",
        ]
    if by_link:
        tier.append("is_shared")
    return f"is_deleted = false AND ({' OR '.join(tier)})"


def key_match(key: str, params: Params) -> str:
    """A note by slug, or by slug OR id when the key is a UUID — so friendly
    `/<slug>` URLs and older `/<uuid>` links both resolve."""
    if _UUID.match(key):
        return f"(slug = {params.add(key)} OR id = {params.add(key)}::uuid)"
    return f"slug = {params.add(key)}"


def escape_like(text: str) -> str:
    """Literal text inside a LIKE pattern: `%` and `_` mean themselves, as
    they did in Prisma's `contains` and `startsWith`."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _anywhere(text: str) -> str:
    return f"%{escape_like(text)}%"


# A search's words as a tsquery: each one as a prefix ('kube':*), all of them
# required. Postgres splits the text with the same parser that built
# search_vector (000003), so a search and a note agree on what a word is —
# "node.js" and "e-mail" included. The lexemes are quoted for the tsquery
# reader, which takes them as they are. NULL for text with no word in it,
# and `@@ NULL` matches nothing, which sends the search to its fallback.
PREFIX_QUERY: Final = (
    "(SELECT string_agg("
    "'''' || replace(replace(lexeme, '\\', '\\\\'), '''', '''''') || ''':*',"
    " ' & ')::tsquery"
    " FROM unnest(to_tsvector('simple', {text})))"
)


def search_match(terms: Sequence[Term], params: Params, *, words: bool) -> str:
    """Every term, in the title or the text, case-insensitively.

    `words` — the full-text index: a term's words as prefixes, and an exact
    term (a phrase, `user_id`) also as written, checked on the notes the
    words have left. Otherwise — the fallback when that finds nothing — every
    term as a substring, inside words too ("netes" finds "Kubernetes"),
    through the trigram indexes. Parenthesized, so it can never widen the
    visibility OR.
    """
    clauses: list[str] = []
    if words:
        text = params.add(" ".join(term.text for term in terms))
        clauses.append(f"search_vector @@ {PREFIX_QUERY.format(text=text)}")
    for term in terms:
        if words and not term.exact:
            continue
        pattern = params.add(_anywhere(term.text))
        clauses.append(f"(title ILIKE {pattern} OR content ILIKE {pattern})")
    return f"({' AND '.join(clauses)})"


def title_rank(terms: Sequence[Term], params: Params) -> str:
    """How much of a search the title holds: 3 every term, 1 some, 0 none.
    Results go best first, and newest first within a rank."""
    if not terms:
        return "0"
    patterns = params.add([_anywhere(term.text) for term in terms])
    return (
        f"((title ILIKE ALL ({patterns}::text[]))::int * 2"
        f" + (title ILIKE ANY ({patterns}::text[]))::int)"
    )


def folder_match(folder: str, params: Params) -> str:
    """The folder and everything below it — on a path boundary.

    The Nuxt app matched a bare prefix, so "Programming" also took
    "Programming2"; this is the fix the rewrite makes. A trailing slash on
    the filter is ignored ("Programming/" is "Programming").
    """
    folder = folder.rstrip("/") or folder
    exact = params.add(folder)
    below = params.add(f"{escape_like(folder)}/%")
    return f"(folder = {exact} OR folder LIKE {below})"


def criteria_match(
    viewer: str | None, criteria: Criteria, params: Params, *, words: bool = True
) -> str:
    clauses = [visible_to(viewer, params)]
    terms = parse_search(criteria.search)
    if terms:
        clauses.append(search_match(terms, params, words=words))
    if criteria.folder:
        clauses.append(folder_match(criteria.folder, params))
    return " AND ".join(clauses)


# ── Row mapping ──────────────────────────────────────────────────────────────


def _to_note(row: asyncpg.Record) -> Note:
    return Note(
        id=row["id"],
        slug=row["slug"],
        title=row["title"],
        folder=row["folder"],
        description=row["description"],
        content=row["content"],
        visibility=Visibility(row["visibility"]),
        is_shared=row["is_shared"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _to_item(row: asyncpg.Record) -> NoteListItem:
    return NoteListItem(
        id=row["id"],
        slug=row["slug"],
        title=row["title"],
        folder=row["folder"],
        content=row["content"],
        visibility=Visibility(row["visibility"]),
        updated_at=row["updated_at"],
    )


def _to_summary(row: asyncpg.Record) -> NoteSummary:
    return NoteSummary(
        id=row["id"],
        slug=row["slug"],
        title=row["title"],
        folder=row["folder"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


class SqlNoteRepository:
    def __init__(self, connection: asyncpg.Connection) -> None:
        self._connection = connection

    async def search(self, viewer: str | None, criteria: Criteria) -> NotePage:
        """A page of a list or a search, and how many there are in all.

        A search looks for its words first, through the full-text index; only
        when no note has them does it look for them inside words too — slower,
        and needed only when the words found nothing.
        """
        page = await self._page(viewer, criteria, words=True)
        if page.total or not parse_search(criteria.search):
            return page
        return await self._page(viewer, criteria, words=False)

    async def _page(
        self, viewer: str | None, criteria: Criteria, *, words: bool
    ) -> NotePage:
        # One statement: the matches are found once, counted, ranked and cut
        # to the page, and only the page's notes are read in full — the text
        # of a match is never read just to be counted.
        params = Params()
        where = criteria_match(viewer, criteria, params, words=words)
        rank = title_rank(parse_search(criteria.search), params)
        page = f"OFFSET {params.add(criteria.offset)}"
        if criteria.limit is not None:
            page = f"LIMIT {params.add(criteria.limit)} {page}"
        rows = await self._connection.fetch(
            "WITH hits AS ("
            f"SELECT id, {rank} AS title_rank, updated_at,"
            " count(*) OVER () AS total"
            f" FROM notes WHERE {where}"
            f" ORDER BY title_rank DESC, updated_at DESC, id {page})"
            f" SELECT {_PAGE_COLUMNS}, hits.total"
            " FROM hits JOIN notes n ON n.id = hits.id"
            " ORDER BY hits.title_rank DESC, hits.updated_at DESC, hits.id",
            *params.values,
        )
        if rows:
            total = int(rows[0]["total"])
        elif criteria.offset:
            # A page past the end: the count went with the rows it was on.
            counting = Params()
            where = criteria_match(viewer, criteria, counting, words=words)
            total = int(
                await self._connection.fetchval(
                    f"SELECT count(*) FROM notes WHERE {where}", *counting.values
                )
            )
        else:
            total = 0
        return NotePage(items=[_to_item(row) for row in rows], total=total)

    async def outline(self, viewer: str | None) -> list[NoteSummary]:
        params = Params()
        rows = await self._connection.fetch(
            f"SELECT {_SUMMARY_COLUMNS} FROM notes WHERE {visible_to(viewer, params)}"
            " ORDER BY created_at, id",
            *params.values,
        )
        return [_to_summary(row) for row in rows]

    async def find(
        self, viewer: str | None, key: str, *, by_link: bool = False
    ) -> Note | None:
        params = Params()
        scope = visible_to(viewer, params, by_link=by_link)
        match = key_match(key, params)
        row = await self._connection.fetchrow(
            f"SELECT {_NOTE_COLUMNS} FROM notes WHERE {scope} AND {match} LIMIT 1",
            *params.values,
        )
        return _to_note(row) if row else None

    async def slug_taken(self, slug: str) -> bool:
        taken: bool = await self._connection.fetchval(
            "SELECT EXISTS (SELECT 1 FROM notes WHERE slug = $1)", slug
        )
        return taken

    async def create(self, owner: str, slug: str, draft: NoteDraft) -> Note:
        try:
            row = await self._connection.fetchrow(
                f"""
                INSERT INTO notes (id, slug, user_id, title, folder,
                                   description, content, visibility, is_shared,
                                   created_at, updated_at)
                VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6,
                        $7::note_visibility, $8, {_NOW}, {_NOW})
                RETURNING {_NOTE_COLUMNS}
                """,
                slug,
                owner,
                draft.title,
                draft.folder,
                draft.description,
                draft.content,
                draft.visibility.value,
                draft.is_shared,
            )
        except asyncpg.UniqueViolationError as taken:
            if taken.constraint_name == "notes_slug_key":
                raise SlugTaken(f"slug {slug} was taken") from taken
            raise
        assert row is not None  # noqa: S101 - RETURNING always yields a row
        return _to_note(row)

    async def update(self, viewer: str, key: str, changes: NoteChanges) -> Note | None:
        params = Params()
        sets = []
        for column, value in changes.written().items():
            if isinstance(value, Visibility):
                sets.append(f"{column} = {params.add(value.value)}::note_visibility")
            else:
                sets.append(f"{column} = {params.add(value)}")
        sets.append(f"updated_at = {_NOW}")
        scope = visible_to(viewer, params)
        # Resolved and written in one statement, with the scope checked again
        # on the row being written: a note soft-deleted between the two halves
        # is not updated.
        row = await self._connection.fetchrow(
            f"""
            UPDATE notes SET {", ".join(sets)}
            WHERE id = (SELECT id FROM notes WHERE {scope} AND {key_match(key, params)}
                        LIMIT 1)
              AND {scope}
            RETURNING {_NOTE_COLUMNS}
            """,
            *params.values,
        )
        return _to_note(row) if row else None

    async def soft_delete(self, viewer: str, key: str) -> bool:
        params = Params()
        deleted = await self._connection.fetchval(
            f"""
            UPDATE notes SET is_deleted = true, updated_at = {_NOW}
            WHERE {visible_to(viewer, params)} AND {key_match(key, params)}
            RETURNING id
            """,
            *params.values,
        )
        return deleted is not None
