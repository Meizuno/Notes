-- Every uploaded image goes with the table. Notes that point at one keep
-- their `/api/files/<id>` links, which then answer 404.
DROP INDEX IF EXISTS note_translations_file_ids_idx;
DROP INDEX IF EXISTS notes_file_ids_idx;
DROP FUNCTION IF EXISTS note_file_ids(text);
DROP TABLE IF EXISTS files;
