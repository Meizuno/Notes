from dataclasses import dataclass

from notes.shared.text import trim
from notes.vault.exceptions import EditNotApplied, NoteNotFound
from notes.vault.models import UNSET, Note, TextEdit, apply_edits, language_of
from notes.vault.ports import NoteRepository
from notes.vault.sections import append_text, replace_section
from notes.vault.use_cases.translate_note import (
    SaveTranslationCommand,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteCommand, UpdateNoteUseCase


@dataclass(frozen=True)
class EditNoteCommand:
    viewer: str
    key: str
    # The version to edit: None, or the note's own language, for the note as
    # written; another for its version in that language, which must be there.
    language: str | None = None
    # Exact replacements, in order (models.apply_edits).
    edits: tuple[TextEdit, ...] = ()
    # A section, by anchor or heading (vault/sections.py): its body becomes
    # `replace_section`, or `append` goes at its end. Without a section,
    # `append` goes at the end of the note.
    section: str | None = None
    replace_section: str | None = None
    append: str | None = None
    title: str | None = None
    # The API token it comes through, by name; None for the app itself.
    token: str | None = None


class EditNoteUseCase:
    """Part of a note changed without sending the rest of it: exact
    replacements in its text, a section's body replaced, text added at the
    end of a section or of the note, the title.

    Everything asked is worked out on the text as it is, and then written at
    once through UpdateNote or SaveTranslation — so the state it replaces is
    kept as a revision, as for any other save — or, when any part of it
    cannot be made, nothing is written at all (EditNotApplied, naming it).
    An edit that leaves the text as it was writes nothing.

    The edits are worked out on the text as read a moment before the write.
    A save landing in between is not lost: it is the state this write
    replaces, and kept in the history like any other.
    """

    def __init__(self, notes: NoteRepository) -> None:
        self._notes = notes
        self._update = UpdateNoteUseCase(notes)
        self._translate = SaveTranslationUseCase(notes)

    async def execute(self, command: EditNoteCommand) -> Note:
        _check(command)
        language = None if command.language is None else language_of(command.language)
        note = await self._notes.find(command.viewer, command.key, language=language)
        if note is None:
            raise NoteNotFound(command.key)
        if language is not None and note.language != language:
            raise EditNotApplied(
                f"The note has no version in {language}; write one with"
                " set_translation."
            )

        content = apply_edits(note.content, command.edits)
        if command.replace_section is not None and command.section is not None:
            content = replace_section(content, command.section, command.replace_section)
        elif command.append is not None:
            content = append_text(content, command.append, command.section)
        title = note.title if command.title is None else trim(command.title)
        if content == note.content and title == note.title:
            return note

        if note.language == note.original_language:
            return await self._update.execute(
                UpdateNoteCommand(
                    viewer=command.viewer,
                    key=note.id,
                    title=UNSET if title == note.title else title,
                    content=UNSET if content == note.content else content,
                    token=command.token,
                )
            )
        return await self._translate.execute(
            SaveTranslationCommand(
                viewer=command.viewer,
                key=note.id,
                language=note.language,
                title=title,
                content=content,
                description=note.description,
                token=command.token,
            )
        )


def _check(command: EditNoteCommand) -> None:
    """What the call asks for has to make sense before anything is read."""
    if command.replace_section is not None and command.append is not None:
        raise EditNotApplied("Give replace_section or append, not both.")
    if command.replace_section is not None and command.section is None:
        raise EditNotApplied("replace_section needs the section it replaces.")
    if command.section is not None and (
        command.replace_section is None and command.append is None
    ):
        raise EditNotApplied(
            "section names where replace_section or append go; give one of them."
        )
    if (
        not command.edits
        and command.replace_section is None
        and command.append is None
        and command.title is None
    ):
        raise EditNotApplied(
            "Nothing to change: give edits, replace_section, append or title."
        )
