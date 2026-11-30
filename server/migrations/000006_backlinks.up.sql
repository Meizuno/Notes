-- Backlinks: which notes link to a note (vault/repositories.py, `backlinks`;
-- what counts as a link is vault/links.py's to say).
--
-- The trigram indexes of 000001 cannot answer it. They index words, not the
-- `](/` in front of one, so "the notes with /rust in them" comes back as
-- "the notes with the word rust in them" — for a note people link to, much
-- of the vault, every one of them read back in full and scanned. On ~2000
-- notes that was half a second a request.
--
-- This index holds, for each text, the keys its links point at: the path
-- after a link's opening — `](`, `]:` (a reference definition) or `href=` —
-- past an optional `/notes/` (the old address), in lower case, so a slug or
-- a UUID written in any case is one lookup. It narrows, it does not decide:
-- it cannot tell a link in code from one in text, and files `/ddd/part`
-- under ddd; the repository reads the few notes it finds precisely.
--
-- Postgres keeps it as notes are written, and building it is the backfill:
-- there is no table of links to keep in step with every save and
-- translation. The regex reads about 30 MB of text a second, a fraction of
-- a millisecond for a usual note.
CREATE FUNCTION note_link_keys(content text) RETURNS text[]
    LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
AS $$
    SELECT coalesce(array_agg(DISTINCT lower(link[1])), '{}')
    FROM regexp_matches(
        content,
        '(?:\]\(|\]:|href[[:space:]]*=)[[:space:]]*[<"'']?/(?:notes/)?([A-Za-z0-9-]+)',
        'gi'
    ) AS link
$$;

CREATE INDEX notes_link_keys_idx ON notes USING GIN (note_link_keys(content));
CREATE INDEX note_translations_link_keys_idx
    ON note_translations USING GIN (note_link_keys(content));
