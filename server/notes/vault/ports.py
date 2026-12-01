from typing import Protocol

from notes.vault.models import (
    Backlink,
    Criteria,
    FileReach,
    Note,
    NoteChanges,
    NoteDraft,
    NotePage,
    NoteSummary,
    Revision,
    RevisionSummary,
    TranslationDraft,
)


class NoteRepository(Protocol):
    """Every read and write of a note, each within a viewer's scope.

    `viewer` is the signed-in user's id, or None for an anonymous caller. The
    visibility rule — anonymous sees PUBLIC; a user sees PUBLIC, PROTECTED and
    their OWN PRIVATE notes; soft-deleted notes are nobody's — is applied by
    every method here and written once, in the implementation's WHERE
    builder. HTTP, MCP and the prompts all come through this port, so a new
    caller cannot forget it.
    """

    async def search(self, viewer: str | None, criteria: Criteria) -> NotePage:
        """Newest-updated first, with the total for pagination. A search
        matches any version of a note — the original or a translation — by
        its words (see repositories.search_match); a folder takes itself and
        everything below it, never a sibling that shares a prefix. Each note
        is listed in `criteria.language` when it has a version in it."""

    async def outline(
        self, viewer: str | None, language: str | None = None
    ) -> list[NoteSummary]:
        """Every visible note, oldest first, without content; titled in
        `language` where it has a version in it."""

    async def find(
        self,
        viewer: str | None,
        key: str,
        *,
        by_link: bool = False,
        language: str | None = None,
    ) -> Note | None:
        """By slug, or by id when the key is a UUID (legacy links); the
        version in `language` when it has one, the original otherwise.

        `by_link` widens the scope to any `is_shared` note — readable by
        whoever holds its URL, anonymous included. Only single-note reads by
        URL pass it; listings and every write keep the tier scope, so a
        shared note is never listed and a stranger with the link cannot edit.
        """

    async def backlinks(
        self,
        viewer: str | None,
        key: str,
        *,
        by_link: bool = False,
        language: str | None = None,
    ) -> list[Backlink] | None:
        """The notes that link to the one at `key`, from any of their
        versions, as vault/links.py reads a link — code is not a link, and a
        note's links to itself do not count. Only the notes the viewer may
        see, by the tier scope: a shared note is never listed here either.
        Ordered by title, each titled in `language` where it has a version
        in it; the context is the version shown when that one has the link.

        None when the note at `key` is not the viewer's to see — with
        `by_link` as `find` takes it — so its links are no more readable than
        it is.
        """

    async def slug_taken(self, slug: str) -> bool:
        """Across every row, soft-deleted ones included: the index is."""

    async def create(self, owner: str, slug: str, draft: NoteDraft) -> Note:
        """Raises SlugTaken when a concurrent create took the slug first."""

    async def update(
        self, viewer: str, key: str, changes: NoteChanges, *, token: str | None = None
    ) -> Note | None:
        """Within the viewer's scope; None when nothing in scope matched. Sets
        updated_at, whatever else it writes.

        The state it replaces is kept as a revision of the note as written,
        in the same transaction — made by `viewer`, through the API token
        named `token` (None: in the app) — unless nothing it holds changed.
        Every write to a note, of any version, takes the note's row first, so
        two writes never keep the same state twice or miss one between."""

    async def soft_delete(self, viewer: str, key: str) -> bool:
        """Marks it deleted within the viewer's scope; whether anything was."""

    async def tag_counts(self, viewer: str | None) -> list[tuple[str, int]]:
        """Every tag on a visible note, with how many carry it, most first."""

    async def related(
        self, viewer: str | None, key: str, language: str | None = None, limit: int = 5
    ) -> list[NoteSummary] | None:
        """Visible notes sharing a tag with this one, the most tags in common
        first; titled in `language` where they have a version in it. None
        when the note itself is out of reach (read as by its URL)."""

    async def save_translation(
        self,
        viewer: str,
        key: str,
        draft: TranslationDraft,
        *,
        token: str | None = None,
    ) -> Note | None:
        """Writes the note's version in draft.language — a new one or over
        the old — within the viewer's write scope, and returns the note in
        that version; None when nothing in scope matched. Raises
        LanguageTaken for the note's own language. The version it replaces
        is kept as a revision, as `update` keeps the note's."""

    async def delete_translation(
        self, viewer: str, key: str, language: str, *, token: str | None = None
    ) -> bool:
        """Removes the version in `language`; whether there was one in scope.
        Its last state is kept as a revision, so a restore brings it back."""

    async def revisions(
        self, viewer: str, key: str, language: str | None = None
    ) -> list[RevisionSummary] | None:
        """The history of one version of the note, newest first: the note
        as written when `language` is None or the note's own, its version in
        `language` otherwise — one since deleted included. Only for a note
        the viewer may edit — the write scope, never by link: an old state
        may hold what was taken out of a note on purpose. None when the
        note is not theirs to edit."""

    async def revision(
        self, viewer: str, key: str, revision_id: int
    ) -> Revision | None:
        """One kept state of the note, in full, in the same scope as
        `revisions`; None when the note is out of reach or the revision is
        not one of its."""

    async def file_reach(self, viewer: str | None, file_id: str) -> FileReach:
        """Whether a note using the uploaded file `file_id` — its text or any
        of its versions' naming `/api/files/<file_id>` — is one the viewer may
        read, in the scope `find(..., by_link=True)` reads in; and whether a
        PUBLIC one is. Who may read a file is decided here, by the notes,
        never by a rule of the file's own."""

    async def every_version(self, viewer: str, folder: str = "") -> list[Note]:
        """Every note the viewer may see by the tier scope — under `folder`
        and below it when one is given — each followed by its versions in
        other languages, for the vault's export (vault/export.py). By folder,
        then slug; a version reads as `find` gives it in its language. A
        note shared by link is not the viewer's to export: it is never
        listed, here either."""
