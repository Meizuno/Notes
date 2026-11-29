-- Full-text search: what list_notes, the sidebar and the prompts look words
-- up in (vault/repositories.py, `search_match`).
--
-- The trigram indexes of 000001 only narrow a search down; every note they
-- leave is then read back in full to check the text. For a common word that
-- is most of the vault, and it is where a search's time went. A tsvector
-- answers from the index alone.
--
-- 'simple': lower-cased words, no stemming and no stop words. There is no
-- Ukrainian dictionary to stem with, and an English one would stem only half
-- the vault; a word finds the words it begins instead (`'kube':*`).
--
-- strip(): words without positions. A quoted phrase is checked against the
-- text itself, on the few notes the words have left, so positions would buy
-- nothing, and without them the vector stays well inside its 1 MB limit.
--
-- What is indexed: the title and the text, minus images pasted in as data
-- URIs — base64 is no words anybody looks for, and megabytes of it — and only
-- the first 200 000 characters. A tsvector over 1 MB is an error, which would
-- refuse the note's save. A word costs its bytes plus four, and takes its
-- characters plus a separator: at most four bytes a character, whatever the
-- text, so 200 000 cannot reach it. A word only past that point is still
-- found, by the substring search the repository falls back to when no note
-- has the words.
ALTER TABLE notes ADD COLUMN search_vector tsvector GENERATED ALWAYS AS (
    strip(to_tsvector('simple', left(
        regexp_replace(
            title || ' ' || content,
            'data:[^;,[:space:])]*;base64,[A-Za-z0-9+/=]*',
            ' ',
            'g'
        ),
        200000
    )))
) STORED;

CREATE INDEX notes_search_vector_idx ON notes USING GIN (search_vector);
