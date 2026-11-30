-- A note's history: every state of it that a change replaced, so that one
-- bad save — an agent's update_note over the whole text, say — can be undone
-- (vault/repositories.py, `_keep_revision`; the rules are in server/AGENTS.md,
-- "History").
--
-- A row is one state of one version: the note as written (`is_original`), or
-- its version in another language. It is written in the same transaction as
-- the change that replaced it, after the note's row is locked, and only when
-- something the state holds was different: a save that changes nothing keeps
-- nothing. `created_at`, `author_id` and `token_name` say when that change
-- was made, by whom, and through which API token — null for the app itself.
--
-- What a state holds is what a restore needs: the title, description and
-- text, and for the note as written its folder, tags, status, visibility,
-- sharing and language as well. A restore brings back the text and where it
-- is filed; who may read the note stays as it is now (see AGENTS.md).
--
-- The note's own columns are copied, not referenced: a revision must outlive
-- every later change to the note. It goes with the note's row, as the
-- translations do; a soft-deleted note keeps its history, as unreadable as
-- the note, for whoever recovers it.
--
-- `author_id` has no foreign key, as notes.user_id has none: the users table
-- does not hold everybody whose id is in the vault.
CREATE TABLE note_revisions (
    id          bigserial PRIMARY KEY,
    note_id     uuid NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    is_original boolean NOT NULL,
    -- The language the state was in: a translation's, or the note's own then.
    language    text NOT NULL CONSTRAINT note_revisions_language_code
                    CHECK (language ~ '^[a-z]{2}$'),
    title       varchar(300) NOT NULL,
    description varchar(500),
    content     text NOT NULL,
    -- The note's, kept with a state of the note as written; null in a
    -- translation's, which has none of its own.
    folder      varchar(500),
    tags        text[],
    status      text,
    visibility  note_visibility,
    is_shared   boolean,
    -- char_length(content), so a list of states never reads their text.
    size        integer NOT NULL,
    author_id   text NOT NULL,
    token_name  text,
    -- UTC, timestamp(3), as notes' own.
    created_at  timestamp(3) NOT NULL
);

-- A version's history, newest first: the list, and what retention prunes.
CREATE INDEX note_revisions_version_idx
    ON note_revisions (note_id, is_original, language, id DESC);
