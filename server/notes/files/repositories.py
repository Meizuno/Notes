from datetime import timedelta
from typing import Final

import asyncpg

from notes.files.models import ORPHAN_GRACE, Image, StoredFile

_FILE_COLUMNS: Final = (
    "id::text AS id, user_id, mime, size, width, height, sha256, created_at"
)

# The files among the `stale` ones that a live note, a version of one, or a
# state in its history (000009: a restore would bring the link back) still
# uses. One probe of migration 000008's index with all of their ids
# (`&&`), so only the few texts that name one of them are read again — never
# a scan of the vault per file, which is what a correlated EXISTS was planned
# as. Not a visibility rule: it asks whether anything at all keeps a file,
# whoever may read it, and a soft-deleted note keeps nothing. Who may READ a
# file is the vault's visible_to, in NoteRepository.file_reach.
_IN_USE: Final = (
    "SELECT used.id FROM notes n"
    " CROSS JOIN LATERAL unnest(note_file_ids(n.content)) AS used (id)"
    " WHERE note_file_ids(n.content) && (SELECT ids FROM stale)"
    " AND n.is_deleted = false"
    " UNION SELECT used.id FROM note_translations t"
    " JOIN notes n ON n.id = t.note_id"
    " CROSS JOIN LATERAL unnest(note_file_ids(t.content)) AS used (id)"
    " WHERE note_file_ids(t.content) && (SELECT ids FROM stale)"
    " AND n.is_deleted = false"
    " UNION SELECT used.id FROM note_revisions r"
    " JOIN notes n ON n.id = r.note_id"
    " CROSS JOIN LATERAL unnest(note_file_ids(r.content)) AS used (id)"
    " WHERE note_file_ids(r.content) && (SELECT ids FROM stale)"
    " AND n.is_deleted = false"
)


def _to_file(row: asyncpg.Record) -> StoredFile:
    return StoredFile(
        id=row["id"],
        user_id=row["user_id"],
        mime=row["mime"],
        size=row["size"],
        width=row["width"],
        height=row["height"],
        sha256=row["sha256"],
        created_at=row["created_at"],
    )


def _count(tag: str) -> int:
    _, _, rows = tag.rpartition(" ")
    return int(rows) if rows.isdigit() else 0


class SqlFileRepository:
    def __init__(self, connection: asyncpg.Connection) -> None:
        self._connection = connection

    async def save(self, owner: str, image: Image) -> StoredFile:
        # The same bytes again are the file already here: its upload time is
        # renewed — which also takes it out of the sweep's reach for another
        # grace period, since the owner is about to use it — and its id
        # comes back. Concurrent uploads of one picture meet on the unique
        # key and get one file.
        row = await self._connection.fetchrow(
            f"""
            INSERT INTO files (user_id, mime, size, width, height, sha256, data)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (user_id, sha256) DO UPDATE SET uploaded_at = now()
            RETURNING {_FILE_COLUMNS}
            """,
            owner,
            image.mime,
            image.size,
            image.width,
            image.height,
            image.sha256,
            image.data,
        )
        assert row is not None  # noqa: S101 - RETURNING always yields a row
        return _to_file(row)

    async def find(self, file_id: str) -> StoredFile | None:
        row = await self._connection.fetchrow(
            f"SELECT {_FILE_COLUMNS} FROM files WHERE id = $1::uuid", file_id
        )
        return _to_file(row) if row is not None else None

    async def data(self, file_id: str) -> bytes | None:
        data: bytes | None = await self._connection.fetchval(
            "SELECT data FROM files WHERE id = $1::uuid", file_id
        )
        return data

    async def sweep(self, grace: timedelta, owner: str | None = None) -> int:
        args: list[object] = [grace]
        stale = "uploaded_at < now() - $1::interval"
        if owner is not None:
            args.append(owner)
            stale += " AND user_id = $2"
        # The DELETE asks `stale` again of each row it removes: a dedupe
        # upload that renewed a file while this ran is waited for, then kept.
        tag: str = await self._connection.execute(
            f"WITH stale AS (SELECT array_agg(id) AS ids FROM files WHERE {stale}),"
            f" in_use AS ({_IN_USE})"
            f" DELETE FROM files WHERE {stale}"
            " AND id NOT IN (SELECT id FROM in_use)",
            *args,
        )
        return _count(tag)


async def sweep_orphan_files(pool: asyncpg.Pool) -> int:
    """The boot-time sweep: every owner's uploads that no live note has used
    for ORPHAN_GRACE. There is no cron here; this and each upload (the
    uploader's own) are when it happens."""
    async with pool.acquire() as connection:
        return await SqlFileRepository(connection).sweep(ORPHAN_GRACE)
