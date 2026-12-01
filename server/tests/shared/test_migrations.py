"""The migrations: idempotent, safe to race, and — the one that matters most —
000001 is a no-op on the database Prisma made: what changes it after that is
the later migrations, and only what they say they add.

tests/fixtures/prisma/ holds the six migration files the Nuxt app's Prisma
applied to production, verbatim. Replaying them builds that database here,
and the baseline must leave it exactly as it was, rows included.
"""

import asyncio
from pathlib import Path

import asyncpg
import pytest

from notes.shared.migrations import MIGRATIONS_DIR, migrate, pending

pytestmark = pytest.mark.usefixtures("pool")

PRISMA = Path(__file__).resolve().parents[1] / "fixtures" / "prisma"

LATEST = 9

# `\d+ notes` of the production copy, as information_schema reads it.
EXPECTED_COLUMNS = [
    ("id", "uuid", None, None, "NO", None),
    ("user_id", "text", None, None, "NO", None),
    ("title", "character varying", 300, None, "NO", None),
    ("folder", "character varying", 500, None, "YES", None),
    ("content", "text", None, None, "NO", "''::text"),
    ("is_deleted", "boolean", None, None, "NO", "false"),
    ("created_at", "timestamp without time zone", None, 3, "NO", "CURRENT_TIMESTAMP"),
    ("updated_at", "timestamp without time zone", None, 3, "NO", "CURRENT_TIMESTAMP"),
    ("visibility", "USER-DEFINED", None, None, "NO", "'PROTECTED'::note_visibility"),
    ("description", "character varying", 500, None, "YES", None),
    ("is_shared", "boolean", None, None, "NO", "false"),
    ("slug", "character varying", 120, None, "NO", None),
]


def _index(name: str, method: str, column: str, *, unique: bool = False) -> str:
    kind = "UNIQUE INDEX" if unique else "INDEX"
    return f"CREATE {kind} {name} ON public.notes USING {method} ({column})"


# What later migrations add to the notes table: 000003 the full-text search
# vector, 000004 the language a note is written in, 000005 tags and a status.
SEARCH_COLUMN = ("search_vector", "tsvector", None, None, "YES", None)
LANGUAGE_COLUMN = ("language", "text", None, None, "NO", "'en'::text")
TAGS_COLUMN = ("tags", "ARRAY", None, None, "NO", "'{}'::text[]")
STATUS_COLUMN = ("status", "text", None, None, "YES", None)
ADDED_COLUMNS = [SEARCH_COLUMN, LANGUAGE_COLUMN, TAGS_COLUMN, STATUS_COLUMN]


def _with_search(indexes: dict[str, str]) -> dict[str, str]:
    """The indexes later migrations add: 000003 the search vector's, 000005
    the tags', 000006 the keys a note's links point at, 000008 the files a
    note's text uses."""
    search, tags = "notes_search_vector_idx", "notes_tags_idx"
    links = "notes_link_keys_idx"
    files = "notes_file_ids_idx"
    return indexes | {
        search: _index(search, "gin", "search_vector"),
        tags: _index(tags, "gin", "tags"),
        links: _index(links, "gin", "note_link_keys(content)"),
        files: _index(files, "gin", "note_file_ids(content)"),
    }


EXPECTED_INDEXES = {
    "notes_pkey": _index("notes_pkey", "btree", "id", unique=True),
    "notes_content_idx": _index("notes_content_idx", "gin", "content gin_trgm_ops"),
    "notes_folder_idx": _index("notes_folder_idx", "btree", "folder"),
    "notes_is_deleted_idx": _index("notes_is_deleted_idx", "btree", "is_deleted"),
    "notes_slug_key": _index("notes_slug_key", "btree", "slug", unique=True),
    "notes_title_idx": _index("notes_title_idx", "gin", "title gin_trgm_ops"),
    "notes_user_id_idx": _index("notes_user_id_idx", "btree", "user_id"),
    "notes_visibility_idx": _index("notes_visibility_idx", "btree", "visibility"),
}


async def _columns(pool: asyncpg.Pool) -> list[tuple[object, ...]]:
    rows = await pool.fetch(
        """
        SELECT column_name, data_type, character_maximum_length, datetime_precision,
               is_nullable, column_default
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'notes'
        ORDER BY ordinal_position
        """
    )
    return [
        (
            r["column_name"],
            r["data_type"],
            r["character_maximum_length"],
            r["datetime_precision"] if r["data_type"].startswith("timestamp") else None,
            r["is_nullable"],
            r["column_default"],
        )
        for r in rows
    ]


async def _indexes(pool: asyncpg.Pool) -> dict[str, str]:
    rows = await pool.fetch(
        "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'notes'"
    )
    return {
        r["indexname"]: r["indexdef"].replace("public.gin_trgm_ops", "gin_trgm_ops")
        for r in rows
    }


async def _catalog(pool: asyncpg.Pool) -> tuple[object, ...]:
    enum = await pool.fetchval(
        """
        SELECT string_agg(enumlabel, ',' ORDER BY enumsortorder)
        FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'note_visibility'
        """
    )
    extension = await pool.fetchval(
        "SELECT count(*) FROM pg_extension WHERE extname = 'pg_trgm'"
    )
    return await _columns(pool), await _indexes(pool), enum, extension


async def _fresh_schema(pool: asyncpg.Pool) -> None:
    await pool.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public")
    # Cached statements on the pooled connections name types that just went.
    await pool.expire_connections()


class TestTheBaseline:
    async def test_builds_the_prisma_table_and_its_search_vector(self, pool):
        columns, indexes, enum, extension = await _catalog(pool)
        assert columns == [*EXPECTED_COLUMNS, *ADDED_COLUMNS]
        assert indexes == _with_search(EXPECTED_INDEXES)
        assert enum == "PRIVATE,PROTECTED,PUBLIC"
        assert extension == 1

    async def test_changes_nothing_on_the_database_prisma_made(self, pool):
        await _fresh_schema(pool)
        for path in sorted(PRISMA.glob("*.sql")):
            await pool.execute(path.read_text(encoding="utf-8"))
        await pool.execute(
            "CREATE TABLE _prisma_migrations (id text PRIMARY KEY, migration_name text)"
        )
        await pool.execute(
            "INSERT INTO _prisma_migrations VALUES ('1', '20260515111224_init')"
        )
        await pool.execute(
            """
            INSERT INTO notes (id, slug, user_id, title, content, visibility, is_shared)
            VALUES (gen_random_uuid(), 'a', 'sso-1', 'A', 'body', 'PRIVATE', false),
                   (gen_random_uuid(), 'b', 'sso-2', 'B', '', 'PUBLIC', true)
            """
        )
        before = await _catalog(pool)
        before_columns, before_indexes = await _columns(pool), await _indexes(pool)
        prisma_columns = ", ".join(column[0] for column in EXPECTED_COLUMNS)
        rows = f"SELECT {prisma_columns} FROM notes ORDER BY slug"
        rows_before = await pool.fetch(rows)

        assert await migrate(pool, MIGRATIONS_DIR) == LATEST

        columns, indexes, *rest = await _catalog(pool)
        assert columns == [*before_columns, *ADDED_COLUMNS]
        assert indexes == _with_search(before_indexes)
        assert rest == list(before[2:])
        assert await pool.fetch(rows) == rows_before
        # The vector is worked out for the notes that were there already.
        assert await pool.fetchval(
            "SELECT array_agg(slug) FROM notes WHERE search_vector @@ 'body'::tsquery"
        ) == ["a"]
        # Prisma's bookkeeping is left exactly where it was.
        assert await pool.fetchval("SELECT count(*) FROM _prisma_migrations") == 1
        # And the app's own tables are there beside it.
        assert await pool.fetchval("SELECT count(*) FROM users") == 0
        # The Prisma-made table is what the baseline would have made.
        assert before[0] == EXPECTED_COLUMNS
        assert before[1] == EXPECTED_INDEXES

    async def test_the_notes_found_are_given_the_language_they_look_like(
        self, pool
    ):
        await _fresh_schema(pool)
        for path in sorted(PRISMA.glob("*.sql")):
            await pool.execute(path.read_text(encoding="utf-8"))
        await pool.execute(
            """
            INSERT INTO notes (id, slug, user_id, title, content)
            VALUES (gen_random_uuid(), 'ua', 'u', 'Нотатка', 'Текст та kubectl apply'),
                   (gen_random_uuid(), 'cz', 'u', 'Poznámka', 'Čeština má háčky ř'),
                   (gen_random_uuid(), 'en', 'u', 'Note', 'Plain English')
            """
        )

        await migrate(pool, MIGRATIONS_DIR)

        found = await pool.fetch("SELECT slug, language FROM notes ORDER BY slug")
        assert [(r["slug"], r["language"]) for r in found] == [
            ("cz", "cs"),
            ("en", "en"),
            ("ua", "uk"),
        ]

    async def test_running_it_twice_by_hand_is_harmless(self, pool):
        sql = (MIGRATIONS_DIR / "000001_notes.up.sql").read_text(encoding="utf-8")
        before = await _catalog(pool)
        await pool.execute(sql)
        assert await _catalog(pool) == before


class TestTheRunner:
    async def test_running_it_again_changes_nothing(self, pool):
        before = await pool.fetchval("SELECT version FROM schema_migrations")
        assert await migrate(pool, MIGRATIONS_DIR) == before == LATEST
        assert not await pool.fetchval("SELECT dirty FROM schema_migrations")

    async def test_two_migrators_at_once_do_not_collide(self, pool):
        await _fresh_schema(pool)
        results = await asyncio.gather(
            *(migrate(pool, MIGRATIONS_DIR) for _ in range(3))
        )
        assert results == [LATEST] * 3
        assert not await pool.fetchval("SELECT dirty FROM schema_migrations")
        assert await pool.fetchval("SELECT count(*) FROM notes") == 0

    async def test_the_lock_is_let_go_afterwards(self, pool):
        await migrate(pool, MIGRATIONS_DIR)
        held = await pool.fetchval(
            "SELECT count(*) FROM pg_locks WHERE locktype = 'advisory'"
        )
        assert held == 0

    async def test_the_baseline_has_no_way_down(self, pool):
        sql = (MIGRATIONS_DIR / "000001_notes.down.sql").read_text(encoding="utf-8")
        with pytest.raises(asyncpg.RaiseError, match="refusing to drop"):
            await pool.execute(sql)
        assert await pool.fetchval("SELECT to_regclass('notes') IS NOT NULL")

    def test_a_number_nobody_used_is_stepped_over(self, tmp_path):
        # Branches take their numbers before they meet: one may arrive with a
        # gap below it, and the runner applies what is there, in order.
        for name in ("000006_a", "000008_c", "000009_d"):
            (tmp_path / f"{name}.up.sql").write_text("SELECT 1", encoding="utf-8")
            (tmp_path / f"{name}.down.sql").write_text("SELECT 1", encoding="utf-8")
        assert [version for version, _ in pending(tmp_path, 6)] == [8, 9]


class TestTheAttachments:
    async def test_down_takes_the_files_and_their_index_and_up_brings_them_back(
        self, pool
    ):
        # Down as the runner would go: 000009, which indexes the history by
        # 000008's function, first.
        layers = ("000009_revision_files", "000008_attachments")
        for name in layers:
            down = MIGRATIONS_DIR / f"{name}.down.sql"
            await pool.execute(down.read_text(encoding="utf-8"))
        try:
            assert not await pool.fetchval("SELECT to_regclass('files') IS NOT NULL")
            assert "notes_file_ids_idx" not in await _indexes(pool)
        finally:
            for name in reversed(layers):
                up = MIGRATIONS_DIR / f"{name}.up.sql"
                await pool.execute(up.read_text(encoding="utf-8"))
            await pool.expire_connections()
        assert await pool.fetchval("SELECT to_regclass('files') IS NOT NULL")

    async def test_a_notes_history_is_indexed_by_the_files_it_names(self, pool):
        # The sweep keeps what a restore could bring back (000009).
        definition = await pool.fetchval(
            "SELECT indexdef FROM pg_indexes"
            " WHERE indexname = 'note_revisions_file_ids_idx'"
        )
        assert definition is not None
        assert "gin (note_file_ids(content))" in definition

    async def test_the_index_reads_every_file_a_text_names(self, pool):
        one, other = (
            "0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c",
            "11111111-2222-3333-4444-555555555555",
        )
        content = (
            f"![a](/api/files/{one.upper()}) and"
            f' <img src="https://x.example/api/files/{one}">'
            f" and /api/files/{other} but /api/files/nope"
        )
        found = await pool.fetchval("SELECT note_file_ids($1)::text[]", content)
        assert sorted(found) == [one, other]
        assert await pool.fetchval("SELECT note_file_ids('')") == []
