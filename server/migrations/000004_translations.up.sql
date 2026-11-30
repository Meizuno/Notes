-- Notes in more than one language: a note has the language it was written
-- in, and may have versions in others. Folder, visibility, sharing, the slug
-- and the links stay the note's; a translation is its title, description
-- and text in another language. A reader is shown the version in the
-- interface's language when there is one, and the original otherwise
-- (vault/repositories.py).

-- The original's language. Notes already here are guessed from their text —
-- mostly Cyrillic is Ukrainian, Czech's own letters are Czech, the rest
-- English — the same rule vault/models.py guess_language applies to a note
-- created without one; anybody can correct it in the editor. The first
-- 20 000 characters decide: enough to tell, and a guess need not read a
-- giant note.
ALTER TABLE notes ADD COLUMN language text NOT NULL DEFAULT 'en'
    CONSTRAINT notes_language_code CHECK (language ~ '^[a-z]{2}$');

UPDATE notes SET language = guess.language
FROM (
    SELECT id,
           CASE
               WHEN cyrillic > 0 AND cyrillic * 2 >= latin THEN 'uk'
               WHEN czech >= 3 THEN 'cs'
               ELSE 'en'
           END AS language
    FROM (
        SELECT id,
               length(regexp_replace(sample, '[^А-Яа-яЁёІіЇїЄєҐґ]', '', 'g')) AS cyrillic,
               length(regexp_replace(sample, '[^A-Za-z]', '', 'g')) AS latin,
               length(regexp_replace(sample, '[^ěščřžůťďňĚŠČŘŽŮŤĎŇ]', '', 'g')) AS czech
        FROM (SELECT id, title || ' ' || left(content, 20000) AS sample FROM notes) AS texts
    ) AS counted
) AS guess
WHERE notes.id = guess.id AND notes.language <> guess.language;

CREATE TABLE note_translations (
    note_id     uuid NOT NULL REFERENCES notes (id) ON DELETE CASCADE,
    language    text NOT NULL CONSTRAINT note_translations_language_code
                    CHECK (language ~ '^[a-z]{2}$'),
    title       varchar(300) NOT NULL,
    description varchar(500),
    content     text NOT NULL DEFAULT '',
    -- UTC, timestamp(3), as notes' own: Prisma's convention, kept.
    created_at  timestamp(3) NOT NULL,
    updated_at  timestamp(3) NOT NULL,
    -- Searched as the note is: the same vector as notes.search_vector (000003).
    search_vector tsvector GENERATED ALWAYS AS (
        strip(to_tsvector('simple', left(
            regexp_replace(
                title || ' ' || content,
                'data:[^;,[:space:])]*;base64,[A-Za-z0-9+/=]*',
                ' ',
                'g'
            ),
            200000
        )))
    ) STORED,
    CONSTRAINT note_translations_pkey PRIMARY KEY (note_id, language)
);

CREATE INDEX note_translations_search_vector_idx
    ON note_translations USING GIN (search_vector);
-- For the substring fallback, as notes' own trigram indexes are.
CREATE INDEX note_translations_title_idx
    ON note_translations USING GIN (title gin_trgm_ops);
CREATE INDEX note_translations_content_idx
    ON note_translations USING GIN (content gin_trgm_ops);
