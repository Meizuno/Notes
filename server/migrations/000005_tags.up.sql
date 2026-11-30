-- Tags and a status: what a note is about across folders, and where it
-- stands. Both are the note's, whatever version of it is read.
--
-- Tags are kept as vault/models.py tag_of leaves them — lower-cased, without
-- the #, inner spaces as - — so equality is the comparison and an array is
-- enough: a GIN index answers "carries all of these" (@>) and "shares any"
-- (&&). A status is one of a few words, or none.
ALTER TABLE notes
    ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
    ADD COLUMN status text CONSTRAINT notes_status
        CHECK (status IN ('draft', 'ready', 'archived'));

CREATE INDEX notes_tags_idx ON notes USING GIN (tags);
