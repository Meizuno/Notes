-- The pictures a note's history still names (000007's note_revisions, 000008's
-- files): kept, like those its text names.
--
-- The sweep removes an upload no live note uses. A state in a note's history
-- may name a picture its text no longer does, and a restore brings that
-- state back — with a link to a file the sweep had removed. So the sweep asks
-- the history too, through the same function and an index of the same kind
-- as the notes' and the versions' (files/repositories.py, _IN_USE).
--
-- Only the sweep: who may READ a file is still whoever may read a note that
-- uses it now (vault/repositories.py, file_reach). A history is for its
-- editors, and a restore makes the picture the note's again.
CREATE INDEX note_revisions_file_ids_idx
    ON note_revisions USING GIN (note_file_ids(content));
