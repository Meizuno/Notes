import re
from collections.abc import Sequence
from dataclasses import replace
from typing import Final

import asyncpg

from notes.vault.exceptions import LanguageTaken, SlugTaken
from notes.vault.links import first_context, in_title_order
from notes.vault.models import (
    REVISION_CHARACTERS_KEPT,
    REVISIONS_ALWAYS_KEPT,
    REVISIONS_KEPT,
    Backlink,
    Criteria,
    FileReach,
    Note,
    NoteChanges,
    NoteDraft,
    NoteListItem,
    NotePage,
    NoteSummary,
    Revision,
    RevisionSummary,
    Term,
    TranslationDraft,
    Visibility,
    parse_search,
    search_filters,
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

# The languages a note has translations in, beside its own.
_TRANSLATED: Final = (
    "ARRAY(SELECT t.language FROM note_translations t"
    " WHERE t.note_id = {note}.id ORDER BY t.language)"
)

_NOTE_COLUMNS: Final = (
    "id::text AS id, slug, title, folder, description, content,"
    " visibility::text AS visibility, is_shared, created_at, updated_at,"
    f" language, {_TRANSLATED.format(note='notes')} AS translations, tags, status"
)
_TRANSLATION_COLUMNS: Final = "title, description, content, updated_at"
# A page of a list, read through the hits it was cut from (`n`), each note in
# the version the reader would rather read (`p`) when it has one.
_PAGE_COLUMNS: Final = (
    "n.id::text AS id, n.slug, coalesce(p.title, n.title) AS title, n.folder,"
    " coalesce(p.content, n.content) AS content,"
    " n.visibility::text AS visibility, n.updated_at,"
    f" ARRAY[n.language] || {_TRANSLATED.format(note='n')} AS languages,"
    " n.tags, n.status"
)

# What a revision keeps of the note as written (migration 000007): `prior` in
# a write's statement selects these, and the same, spelled over the written
# row, say whether anything changed.
_STATE_COLUMNS: Final = (
    "id, language, title, description, content, folder, tags, status,"
    " visibility, is_shared"
)
# The text is compared without its fold markers (models.unfolded): a click
# that folds a section saves the note, and is no change worth keeping.
_UNFOLDED: Final = (
    "regexp_replace({row}.content,"
    " '[[:blank:]]*<!--[[:space:]]*collapsed[[:space:]]*-->', '', 'g')"
)
_STATE_OF: Final = (
    "{row}.title, {row}.description, " + _UNFOLDED + ", {row}.folder, {row}.tags,"
    " {row}.status, {row}.visibility::text, {row}.is_shared, {row}.language"
)
_TEXT_OF: Final = "{row}.title, {row}.description, " + _UNFOLDED
# One version's history: the note as written, or its version in a language.
_VERSION: Final = (
    "note_id = {note}::uuid AND is_original = {original}"
    " AND ({original} OR language = {language}::text)"
)
_REVISION_COLUMNS: Final = (
    "r.id, r.note_id::text AS note_id, r.language, r.is_original, r.created_at,"
    " r.author_id, coalesce(u.name, u.email) AS author, r.token_name, r.title,"
    " r.size"
)



class Params:
    """Positional parameters, and the `$n` placeholder for each one added."""

    def __init__(self) -> None:
        self.values: list[object] = []

    def add(self, value: object) -> str:
        self.values.append(value)
        return f"${len(self.values)}"


def shown_title(language: str | None, params: Params) -> str:
    """A note's title in `language` where it has a version in it, else its
    own — for a statement over `notes`."""
    if language is None:
        return "title"
    return (
        "coalesce((SELECT p.title FROM note_translations p"
        f" WHERE p.note_id = notes.id AND p.language = {params.add(language)}),"
        " title)"
    )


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


def title_rank(terms: Sequence[Term], params: Params, title: str = "title") -> str:
    """How much of a search the title holds — the title the reader is shown:
    3 every term, 1 some, 0 none. Results go best first, and newest first
    within a rank."""
    if not terms:
        return "0"
    patterns = params.add([_anywhere(term.text) for term in terms])
    return (
        f"(({title} ILIKE ALL ({patterns}::text[]))::int * 2"
        f" + ({title} ILIKE ANY ({patterns}::text[]))::int)"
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


def links_to(slug: str, note_id: str, params: Params) -> str:
    """Text whose links may point at the note at `/<slug>` — or at its id, as
    older links do — for a statement over `notes` or `note_translations`.

    Answered by the GIN index on the keys each text's links point at
    (migration 000006, `note_link_keys`), never by reading the text. A
    narrowing, not the rule: the index cannot tell a link in code from one
    in text, and vault/links.py reads the few rows it leaves precisely.
    """
    keys = params.add([slug.lower(), note_id.lower()])
    return f"note_link_keys(content) && {keys}::text[]"


def uses_file(file_id: str, params: Params) -> str:
    """Text that names the uploaded file at `/api/files/<file_id>`, for a
    statement over `notes` or `note_translations` — answered by migration
    000008's GIN index on `note_file_ids(content)`, never by reading text."""
    return f"note_file_ids(content) @> ARRAY[{params.add(file_id)}::uuid]"


def criteria_match(
    viewer: str | None, criteria: Criteria, params: Params, *, words: bool = True
) -> str:
    clauses = [visible_to(viewer, params)]
    # A search's #tag and status: words, beside the criteria's own.
    asked_tags, asked_status = search_filters(criteria.search)
    tags = list(dict.fromkeys((*criteria.tags, *asked_tags)))
    if tags:
        clauses.append(f"tags @> {params.add(tags)}::text[]")
    status = criteria.status or asked_status
    if status:
        clauses.append(f"status = {params.add(status)}")
    terms = parse_search(criteria.search)
    if terms:
        # Any version of the note may hold the words: the original, or one of
        # its translations. Each side is answered from its own index.
        own = search_match(terms, params, words=words)
        clauses.append(
            f"id IN (SELECT id FROM notes WHERE {own}"
            f" UNION SELECT note_id FROM note_translations WHERE {own})"
        )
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
        language=row["language"],
        original_language=row["language"],
        languages=(row["language"], *row["translations"]),
        tags=tuple(row["tags"]),
        status=row["status"],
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
        languages=tuple(row["languages"]),
        tags=tuple(row["tags"]),
        status=row["status"],
    )


def _to_backlink(
    versions: list[asyncpg.Record], target: asyncpg.Record, language: str | None
) -> Backlink | None:
    """A note that may link, from the rows of its versions that may — if one
    of them really does. The version the reader is shown is read first, then
    the note as written, so the context is in the title's language whenever
    that version has the link."""
    note = versions[0]

    def preference(row: asyncpg.Record) -> tuple[bool, bool]:
        return row["version"] != language, row["version"] != note["original"]

    ordered = sorted(versions, key=preference)
    context = first_context(
        (row["body"] for row in ordered), target["slug"], target["id"]
    )
    if context is None:
        return None
    return Backlink(
        id=note["id"],
        slug=note["slug"],
        title=note["title"],
        folder=note["folder"],
        context=context.text,
        link=(context.start, context.end),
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


def _keep_revision(
    params: Params, viewer: str, token: str | None, *, original: bool, source: str
) -> str:
    """The INSERT that keeps `prior` — the state a write's statement replaced
    — as a revision made by `viewer` through `token`, now, from `source` (the
    FROM list: `prior`, or `prior, written` when the caller compares the two).
    The caller adds the condition, if any, and the RETURNING."""
    author = params.add(viewer)
    via = params.add(token)
    own = (
        "prior.folder, prior.tags, prior.status, prior.visibility, prior.is_shared"
        if original
        else "NULL, NULL, NULL, NULL::note_visibility, NULL"
    )
    return (
        "INSERT INTO note_revisions (note_id, is_original, language, title,"
        " description, content, folder, tags, status, visibility, is_shared,"
        " size, author_id, token_name, created_at)"
        f" SELECT prior.id, {'true' if original else 'false'}, prior.language,"
        f" prior.title, prior.description, prior.content, {own},"
        f" char_length(prior.content), {author}::text, {via}::text, {_NOW}"
        f" FROM {source}"
    )


def _to_revision_summary(row: asyncpg.Record) -> RevisionSummary:
    return RevisionSummary(
        id=row["id"],
        note_id=row["note_id"],
        language=row["language"],
        original=row["is_original"],
        created_at=row["created_at"],
        author_id=row["author_id"],
        author=row["author"],
        token=row["token_name"],
        title=row["title"],
        size=row["size"],
    )


def _to_revision(row: asyncpg.Record) -> Revision:
    return Revision(
        id=row["id"],
        note_id=row["note_id"],
        language=row["language"],
        original=row["is_original"],
        created_at=row["created_at"],
        author_id=row["author_id"],
        author=row["author"],
        token=row["token_name"],
        title=row["title"],
        size=row["size"],
        description=row["description"],
        content=row["content"],
        folder=row["folder"],
        tags=None if row["tags"] is None else tuple(row["tags"]),
        status=row["status"],
        visibility=None if row["visibility"] is None else Visibility(row["visibility"]),
        is_shared=row["is_shared"],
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
        terms = parse_search(criteria.search)
        # Only a search is ranked; the shown title's parameter is added only
        # when the statement will use it, or Postgres cannot type it.
        rank = (
            title_rank(terms, params, shown_title(criteria.language, params))
            if terms
            else "0"
        )
        page = f"OFFSET {params.add(criteria.offset)}"
        if criteria.limit is not None:
            page = f"LIMIT {params.add(criteria.limit)} {page}"
        preferred = params.add(criteria.language)
        rows = await self._connection.fetch(
            "WITH hits AS ("
            f"SELECT id, {rank} AS title_rank, updated_at,"
            " count(*) OVER () AS total"
            f" FROM notes WHERE {where}"
            f" ORDER BY title_rank DESC, updated_at DESC, id {page})"
            f" SELECT {_PAGE_COLUMNS}, hits.total"
            " FROM hits JOIN notes n ON n.id = hits.id"
            " LEFT JOIN note_translations p"
            f" ON p.note_id = n.id AND p.language = {preferred}::text"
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

    async def outline(
        self, viewer: str | None, language: str | None = None
    ) -> list[NoteSummary]:
        params = Params()
        title = shown_title(language, params)
        rows = await self._connection.fetch(
            f"SELECT id::text AS id, slug, {title} AS title, folder, created_at,"
            f" updated_at FROM notes WHERE {visible_to(viewer, params)}"
            " ORDER BY created_at, id",
            *params.values,
        )
        return [_to_summary(row) for row in rows]

    async def find(
        self,
        viewer: str | None,
        key: str,
        *,
        by_link: bool = False,
        language: str | None = None,
    ) -> Note | None:
        params = Params()
        scope = visible_to(viewer, params, by_link=by_link)
        match = key_match(key, params)
        row = await self._connection.fetchrow(
            f"SELECT {_NOTE_COLUMNS} FROM notes WHERE {scope} AND {match} LIMIT 1",
            *params.values,
        )
        if row is None:
            return None
        note = _to_note(row)
        if language is None or language == note.language:
            return note
        if language not in note.languages:
            return note
        version = await self._connection.fetchrow(
            f"SELECT {_TRANSLATION_COLUMNS} FROM note_translations"
            " WHERE note_id = $1::uuid AND language = $2",
            note.id,
            language,
        )
        if version is None:  # removed between the two reads
            return note
        return replace(
            note,
            title=version["title"],
            description=version["description"],
            content=version["content"],
            updated_at=version["updated_at"],
            language=language,
        )

    async def backlinks(
        self,
        viewer: str | None,
        key: str,
        *,
        by_link: bool = False,
        language: str | None = None,
    ) -> list[Backlink] | None:
        params = Params()
        scope = visible_to(viewer, params, by_link=by_link)
        target = await self._connection.fetchrow(
            "SELECT id::text AS id, slug FROM notes"
            f" WHERE {scope} AND {key_match(key, params)} LIMIT 1",
            *params.values,
        )
        if target is None:
            return None
        # Every version that may link — the notes' own text and their
        # translations', each found through its own index of link keys — and
        # the note it belongs to, if the viewer may see that note. Only these
        # few are read in full, and links.py decides which really link: a
        # link in code is in the text too, and SQL cannot tell it from one
        # that is not.
        params = Params()
        linking = links_to(target["slug"], target["id"], params)
        title = shown_title(language, params)
        rows = await self._connection.fetch(
            "WITH linking (note_id, version, body) AS ("
            f"SELECT id, language, content FROM notes WHERE {linking}"
            " UNION ALL"
            " SELECT note_id, language, content FROM note_translations"
            f" WHERE {linking})"
            f" SELECT notes.id::text AS id, slug, {title} AS title, folder,"
            " notes.language AS original, linking.version, linking.body"
            " FROM linking JOIN notes ON notes.id = linking.note_id"
            f" WHERE {visible_to(viewer, params)}"
            f" AND notes.id <> {params.add(target['id'])}::uuid",
            *params.values,
        )
        by_note: dict[str, list[asyncpg.Record]] = {}
        for row in rows:
            by_note.setdefault(row["id"], []).append(row)
        found = (
            _to_backlink(versions, target, language) for versions in by_note.values()
        )
        return in_title_order(backlink for backlink in found if backlink is not None)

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
                                   language, tags, status, created_at, updated_at)
                VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6,
                        $7::note_visibility, $8, $9, $10, $11, {_NOW}, {_NOW})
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
                draft.language,
                list(draft.tags),
                draft.status,
            )
        except asyncpg.UniqueViolationError as taken:
            if taken.constraint_name == "notes_slug_key":
                raise SlugTaken(f"slug {slug} was taken") from taken
            raise
        assert row is not None  # noqa: S101 - RETURNING always yields a row
        return _to_note(row)

    async def _lock(self, viewer: str, key: str) -> asyncpg.Record | None:
        """The note at `key` within the viewer's write scope, its row locked
        until the transaction ends: every write to a note, of any version,
        takes it first, so the state a revision keeps is the one the write
        replaced — never an older one a concurrent write had already
        replaced."""
        params = Params()
        return await self._connection.fetchrow(
            "SELECT id::text AS id, language FROM notes"
            f" WHERE {visible_to(viewer, params)} AND {key_match(key, params)}"
            " LIMIT 1 FOR UPDATE",
            *params.values,
        )

    async def update(
        self, viewer: str, key: str, changes: NoteChanges, *, token: str | None = None
    ) -> Note | None:
        async with self._connection.transaction():
            target = await self._lock(viewer, key)
            if target is None:
                return None
            params = Params()
            note_id = params.add(target["id"])
            sets = []
            for column, value in changes.written().items():
                if isinstance(value, Visibility):
                    sets.append(
                        f"{column} = {params.add(value.value)}::note_visibility"
                    )
                else:
                    sets.append(f"{column} = {params.add(value)}")
            sets.append(f"updated_at = {_NOW}")
            # The note's own language may not become one it has a translation
            # in: two versions in one language would leave a reader with no
            # way to tell which they were shown.
            clash = ""
            if isinstance(changes.language, str):
                clash = (
                    " AND NOT EXISTS (SELECT 1 FROM note_translations t"
                    " WHERE t.note_id = notes.id"
                    f" AND t.language = {params.add(changes.language)})"
                )
            # `prior` is the row as this statement found it — before its own
            # UPDATE, which the other parts of one statement never see — and
            # it is kept only when what it holds differs from what replaced it.
            keep = _keep_revision(
                params, viewer, token, original=True, source="prior, written"
            )
            row = await self._connection.fetchrow(
                f"""
                WITH prior AS (
                    SELECT {_STATE_COLUMNS} FROM notes WHERE id = {note_id}::uuid
                ), written AS (
                    UPDATE notes SET {", ".join(sets)}
                    WHERE id = {note_id}::uuid{clash}
                    RETURNING {_NOTE_COLUMNS}
                ), kept AS (
                    {keep}
                    WHERE ({_STATE_OF.format(row="prior")})
                          IS DISTINCT FROM ({_STATE_OF.format(row="written")})
                    RETURNING id
                )
                SELECT written.*, EXISTS (SELECT 1 FROM kept) AS kept FROM written
                """,
                *params.values,
            )
            if row is None:
                # The note is in scope — it is locked — so only the clash
                # stopped the write.
                raise LanguageTaken(
                    f"The note already has a version in {changes.language}"
                )
            if row["kept"]:
                await self._prune(target["id"], original=True, language=None)
            return _to_note(row)

    async def save_translation(
        self,
        viewer: str,
        key: str,
        draft: TranslationDraft,
        *,
        token: str | None = None,
    ) -> Note | None:
        async with self._connection.transaction():
            target = await self._lock(viewer, key)
            if target is None:
                return None
            if draft.language == target["language"]:
                raise LanguageTaken(f"The note is written in {draft.language}")
            params = Params()
            note_id = params.add(target["id"])
            language = params.add(draft.language)
            keep = _keep_revision(
                params, viewer, token, original=False, source="prior, written"
            )
            kept = await self._connection.fetchval(
                f"""
                WITH prior AS (
                    SELECT note_id AS id, language, title, description, content
                    FROM note_translations
                    WHERE note_id = {note_id}::uuid AND language = {language}
                ), written AS (
                    INSERT INTO note_translations (note_id, language, title,
                                                   description, content,
                                                   created_at, updated_at)
                    VALUES ({note_id}::uuid, {language}, {params.add(draft.title)},
                            {params.add(draft.description)},
                            {params.add(draft.content)}, {_NOW}, {_NOW})
                    ON CONFLICT (note_id, language) DO UPDATE
                       SET title = EXCLUDED.title,
                           description = EXCLUDED.description,
                           content = EXCLUDED.content,
                           updated_at = EXCLUDED.updated_at
                    RETURNING title, description, content
                ), kept AS (
                    {keep}
                    WHERE ({_TEXT_OF.format(row="prior")})
                          IS DISTINCT FROM ({_TEXT_OF.format(row="written")})
                    RETURNING id
                )
                SELECT EXISTS (SELECT 1 FROM kept)
                """,
                *params.values,
            )
            if kept:
                await self._prune(
                    target["id"], original=False, language=draft.language
                )
            return await self.find(viewer, target["id"], language=draft.language)

    async def delete_translation(
        self, viewer: str, key: str, language: str, *, token: str | None = None
    ) -> bool:
        async with self._connection.transaction():
            target = await self._lock(viewer, key)
            if target is None:
                return False
            params = Params()
            note_id = params.add(target["id"])
            gone = params.add(language)
            keep = _keep_revision(params, viewer, token, original=False, source="prior")
            deleted = await self._connection.fetchval(
                f"""
                WITH prior AS (
                    DELETE FROM note_translations
                    WHERE note_id = {note_id}::uuid AND language = {gone}
                    RETURNING note_id AS id, language, title, description, content
                ), kept AS (
                    {keep}
                    RETURNING id
                )
                SELECT count(*) FROM prior
                """,
                *params.values,
            )
            if deleted:
                await self._prune(target["id"], original=False, language=language)
            return bool(deleted)

    async def _prune(
        self, note_id: str, *, original: bool, language: str | None
    ) -> None:
        """Retention, for one version's history (models.REVISIONS_KEPT and
        the two beside it): the newest states, as many as fit."""
        await self._connection.execute(
            f"""
            DELETE FROM note_revisions WHERE id IN (
                SELECT id FROM (
                    SELECT id, row_number() OVER newest AS n,
                           sum(size) OVER newest AS characters
                    FROM note_revisions
                    WHERE {_VERSION.format(note="$1", original="$2", language="$3")}
                    WINDOW newest AS (ORDER BY id DESC)
                ) AS history
                WHERE n > $4 OR (n > $5 AND characters > $6)
            )
            """,
            note_id,
            original,
            language,
            REVISIONS_KEPT,
            REVISIONS_ALWAYS_KEPT,
            REVISION_CHARACTERS_KEPT,
        )

    async def revisions(
        self, viewer: str, key: str, language: str | None = None
    ) -> list[RevisionSummary] | None:
        note = await self.find(viewer, key)
        if note is None:
            return None
        original = language is None or language == note.original_language
        rows = await self._connection.fetch(
            f"SELECT {_REVISION_COLUMNS} FROM note_revisions r"
            " LEFT JOIN users u ON u.id = r.author_id"
            f" WHERE {_VERSION.format(note='$1', original='$2', language='$3')}"
            " ORDER BY r.id DESC",
            note.id,
            original,
            None if original else language,
        )
        return [_to_revision_summary(row) for row in rows]

    async def revision(
        self, viewer: str, key: str, revision_id: int
    ) -> Revision | None:
        params = Params()
        # The scope, and the note, are resolved inside the subquery, over
        # `notes` alone: a revision has columns of the same names.
        note = (
            f"(SELECT id FROM notes WHERE {visible_to(viewer, params)}"
            f" AND {key_match(key, params)} LIMIT 1)"
        )
        row = await self._connection.fetchrow(
            f"SELECT {_REVISION_COLUMNS}, r.description, r.content, r.folder,"
            " r.tags, r.status, r.visibility::text AS visibility, r.is_shared"
            " FROM note_revisions r LEFT JOIN users u ON u.id = r.author_id"
            f" WHERE r.id = {params.add(revision_id)} AND r.note_id = {note}",
            *params.values,
        )
        return None if row is None else _to_revision(row)

    async def tag_counts(self, viewer: str | None) -> list[tuple[str, int]]:
        params = Params()
        rows = await self._connection.fetch(
            "SELECT tag, count(*) AS notes FROM notes, unnest(tags) AS tag"
            f" WHERE {visible_to(viewer, params)}"
            " GROUP BY tag ORDER BY notes DESC, tag",
            *params.values,
        )
        return [(row["tag"], int(row["notes"])) for row in rows]

    async def related(
        self, viewer: str | None, key: str, language: str | None = None, limit: int = 5
    ) -> list[NoteSummary] | None:
        note = await self.find(viewer, key, by_link=True)
        if note is None:
            return None
        if not note.tags:
            return []
        params = Params()
        title = shown_title(language, params)
        tags = params.add(list(note.tags))
        rows = await self._connection.fetch(
            f"SELECT id::text AS id, slug, {title} AS title, folder, created_at,"
            f" updated_at FROM notes WHERE {visible_to(viewer, params)}"
            f" AND tags && {tags}::text[] AND id <> {params.add(note.id)}::uuid"
            # The most tags in common first, then the most recently touched.
            f" ORDER BY cardinality(ARRAY(SELECT unnest(tags)"
            f" INTERSECT SELECT unnest({tags}::text[]))) DESC, updated_at DESC, id"
            f" LIMIT {params.add(limit)}",
            *params.values,
        )
        return [_to_summary(row) for row in rows]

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

    async def file_reach(self, viewer: str | None, file_id: str) -> FileReach:
        # The notes whose text or a version of it names the file, each side
        # through its own index; then the scope a note's page is read in for
        # this viewer, and the anonymous one for anybody.
        params = Params()
        using = uses_file(file_id, params)
        row = await self._connection.fetchrow(
            f"WITH using_file AS (SELECT id FROM notes WHERE {using}"
            f" UNION SELECT note_id FROM note_translations WHERE {using})"
            " SELECT EXISTS (SELECT 1 FROM notes JOIN using_file USING (id)"
            f" WHERE {visible_to(viewer, params, by_link=True)}) AS viewer,"
            " EXISTS (SELECT 1 FROM notes JOIN using_file USING (id)"
            f" WHERE {visible_to(None, params)}) AS anyone",
            *params.values,
        )
        assert row is not None  # noqa: S101 - a SELECT of two EXISTS is one row
        return FileReach(viewer=row["viewer"], anyone=row["anyone"])

    async def every_version(self, viewer: str, folder: str = "") -> list[Note]:
        params = Params()
        where = visible_to(viewer, params)
        if folder:
            where += f" AND {folder_match(folder, params)}"
        rows = await self._connection.fetch(
            f"SELECT {_NOTE_COLUMNS} FROM notes WHERE {where}"
            " ORDER BY folder NULLS FIRST, slug",
            *params.values,
        )
        notes = [_to_note(row) for row in rows]
        if not notes:
            return []
        # The versions of exactly the notes the scope gave, so the rule stays
        # the one statement above.
        versions = await self._connection.fetch(
            f"SELECT note_id::text AS note_id, language, {_TRANSLATION_COLUMNS}"
            " FROM note_translations WHERE note_id = ANY($1::uuid[])"
            " ORDER BY language",
            [note.id for note in notes],
        )
        by_note: dict[str, list[asyncpg.Record]] = {}
        for row in versions:
            by_note.setdefault(row["note_id"], []).append(row)
        found: list[Note] = []
        for note in notes:
            found.append(note)
            found.extend(
                replace(
                    note,
                    title=row["title"],
                    description=row["description"],
                    content=row["content"],
                    updated_at=row["updated_at"],
                    language=row["language"],
                )
                for row in by_note.get(note.id, [])
            )
        return found
