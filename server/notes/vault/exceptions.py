from notes.shared.exceptions import DomainError, InvalidInput, NotFound


class NoteNotFound(NotFound):
    """A note that does not exist, is deleted, or is not the caller's to see.

    One answer for all three, so a PRIVATE note's existence never leaks.
    Carries what the Nuxt app's did: statusMessage "Note not found" and the
    key in the message.
    """

    status_message = "Note not found"

    def __init__(self, key: str | None = None) -> None:
        super().__init__(f"Note {key} not found" if key else "Note not found")


class InvalidNote(InvalidInput):
    """A field the boundary should have refused and did not — MCP, or a
    future caller. Rendered as a validation failure."""


class TitleRequired(InvalidNote):
    """Its own type because MCP answers it with a tool result of its own,
    `{"error": "Title is required"}`, as the Nuxt tools did."""


class LanguageNotSupported(InvalidNote):
    """A language no note can be in: not one of models.LANGUAGES."""


class LanguageTaken(DomainError):
    """A version in a language the note already has one in another way: a
    translation into the note's own language, or the note's language changed
    to one it has a translation in. Saying which is the caller's job."""

    code = "language_taken"
    status = 409
    status_message = "Conflict"


class SlugTaken(DomainError):
    """The slug the INSERT tried was taken by a concurrent create between the
    check and the write. CreateNoteUseCase catches it and tries the next."""

    code = "slug_taken"
    status = 409
    status_message = "Conflict"


class RevisionNotFound(NotFound):
    """A kept state that is not the note's — or not there any more, gone with
    the history's retention. Asked for only once the note itself was found."""

    status_message = "Revision not found"

    def __init__(self, revision: int | None = None) -> None:
        super().__init__(
            f"Revision {revision} not found" if revision else "Revision not found"
        )


class EditNotApplied(InvalidNote):
    """A partial edit that cannot be made as asked: text to replace found no
    times or several, a section that is not there. Nothing was written; the
    message says which edit, so the caller can fix that one and try again."""

    code = "edit_not_applied"


class SectionNotFound(EditNotApplied):
    """A section asked for by a heading or an anchor no heading of the note
    has — or that several have. The message lists the anchors there are."""

    code = "section_not_found"
