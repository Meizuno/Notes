-- Images in notes, stored as files of their own (notes/files/, served at
-- /api/files/<id>).
--
-- A picture pasted into the editor used to stay in the note's text as a
-- data: URI: a megabyte of base64 in the content, in the editor, in every
-- list and get response, and in every MCP get_note an agent paid tokens to
-- read. Now it is a row here, and the note says ![alt](/api/files/<id>).
--
-- In the database rather than on a volume: this app has no volume, and the
-- shared Postgres is what the infrastructure backs up. An image is at most
-- 10 MiB (files/models.py). A value that size is TOASTed out of line, and
-- EXTERNAL storage skips compressing what PNG, JPEG, GIF, WebP and AVIF have
-- already compressed.
CREATE TABLE files (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- The uploader: notes.user_id's ids. No foreign key, for the reason
    -- notes have none (000002): the extraction script files a picture under
    -- its note's owner, who need not have an account here.
    user_id     text NOT NULL,
    -- What the file's own bytes say it is, never what the uploader said.
    mime        text NOT NULL CONSTRAINT files_mime_image CHECK (
                    mime IN ('image/png', 'image/jpeg', 'image/gif',
                             'image/webp', 'image/avif')),
    size        integer NOT NULL CONSTRAINT files_size_positive CHECK (size > 0),
    -- From the header, where reading it is cheap; null where it is not.
    width       integer,
    height      integer,
    -- Hex. Also the ETag: the bytes behind an id never change.
    sha256      text NOT NULL,
    data        bytea NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    -- When the owner last uploaded these bytes. A second upload of the same
    -- picture is the first one again (one file per owner and hash), and the
    -- grace an upload no note uses yet has before the sweep counts from here.
    uploaded_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT files_user_sha256_key UNIQUE (user_id, sha256)
);
ALTER TABLE files ALTER COLUMN data SET STORAGE EXTERNAL;
CREATE INDEX files_uploaded_at_idx ON files (uploaded_at);

-- Which files a text uses: the ids after `/api/files/`, anywhere in it —
-- `![alt](/api/files/<id>)`, an <img src>, an absolute URL with the site in
-- front. As 000006's note_link_keys, an index rather than a table: Postgres
-- keeps it as notes and their versions are written, by whatever path, and
-- building it is the backfill. Code counts too, deliberately: a reader who
-- can see a file's URL in a note may as well be able to open it, and a file
-- kept a while longer than it had to be costs nothing.
--
-- Who may read a file is whoever may read a note that uses it
-- (vault/repositories.py, `file_reach`, through visible_to), and the sweep
-- removes uploads no live note uses (files/repositories.py).
CREATE FUNCTION note_file_ids(content text) RETURNS uuid[]
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
    SELECT coalesce(array_agg(DISTINCT ref[1]::uuid), '{}')
    FROM regexp_matches(
        content,
        '/api/files/([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})',
        'g'
    ) AS ref
$$;

CREATE INDEX notes_file_ids_idx ON notes USING GIN (note_file_ids(content));
CREATE INDEX note_translations_file_ids_idx
    ON note_translations USING GIN (note_file_ids(content));
