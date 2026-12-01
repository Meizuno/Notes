import asyncpg
from fastapi import Depends, Request

from notes.shared.api.dependencies import get_connection
from notes.vault.models import LANGUAGES
from notes.vault.ports import NoteRepository
from notes.vault.repositories import SqlNoteRepository
from notes.vault.use_cases.create_note import CreateNoteUseCase
from notes.vault.use_cases.delete_note import DeleteNoteUseCase
from notes.vault.use_cases.export_notes import ExportNotesUseCase
from notes.vault.use_cases.find_published_note import FindPublishedNoteUseCase
from notes.vault.use_cases.list_backlinks import ListBacklinksUseCase
from notes.vault.use_cases.list_notes import ListNotesUseCase
from notes.vault.use_cases.list_pages import ListPagesUseCase
from notes.vault.use_cases.list_revisions import ListRevisionsUseCase
from notes.vault.use_cases.read_graph import ReadGraphUseCase
from notes.vault.use_cases.read_note import ReadNoteUseCase
from notes.vault.use_cases.read_revision import ReadRevisionUseCase
from notes.vault.use_cases.read_tree import ReadTreeUseCase
from notes.vault.use_cases.restore_revision import RestoreRevisionUseCase
from notes.vault.use_cases.tags import ListTagsUseCase, ReadRelatedUseCase
from notes.vault.use_cases.translate_note import (
    DeleteTranslationUseCase,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteUseCase

# The interface's language, as the client keeps it (client/src/lib/i18n.ts).
LANGUAGE_COOKIE = "locale"


def get_language(request: Request) -> str | None:
    """The language the reader would rather read notes in: `?lang=`, which a
    link can carry, else the interface's, from its cookie; None when neither
    names a language a note can be in — then a note is read as written."""
    for asked in (
        request.query_params.get("lang"),
        request.cookies.get(LANGUAGE_COOKIE),
    ):
        if asked in LANGUAGES:
            return asked
    return None


async def get_note_repo(
    connection: asyncpg.Connection = Depends(get_connection),
) -> NoteRepository:
    return SqlNoteRepository(connection)


async def get_list_notes_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ListNotesUseCase:
    return ListNotesUseCase(notes)


async def get_read_note_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ReadNoteUseCase:
    return ReadNoteUseCase(notes)


async def get_list_backlinks_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ListBacklinksUseCase:
    return ListBacklinksUseCase(notes)


async def get_create_note_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> CreateNoteUseCase:
    return CreateNoteUseCase(notes)


async def get_update_note_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> UpdateNoteUseCase:
    return UpdateNoteUseCase(notes)


async def get_delete_note_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> DeleteNoteUseCase:
    return DeleteNoteUseCase(notes)


async def get_read_tree_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ReadTreeUseCase:
    return ReadTreeUseCase(notes)


async def get_read_graph_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ReadGraphUseCase:
    return ReadGraphUseCase(notes)


async def get_find_published_note_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> FindPublishedNoteUseCase:
    return FindPublishedNoteUseCase(notes)


async def get_list_pages_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ListPagesUseCase:
    return ListPagesUseCase(notes)


async def get_save_translation_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> SaveTranslationUseCase:
    return SaveTranslationUseCase(notes)


async def get_delete_translation_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> DeleteTranslationUseCase:
    return DeleteTranslationUseCase(notes)


async def get_list_tags_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ListTagsUseCase:
    return ListTagsUseCase(notes)


async def get_read_related_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ReadRelatedUseCase:
    return ReadRelatedUseCase(notes)


async def get_list_revisions_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ListRevisionsUseCase:
    return ListRevisionsUseCase(notes)


async def get_read_revision_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ReadRevisionUseCase:
    return ReadRevisionUseCase(notes)


async def get_restore_revision_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> RestoreRevisionUseCase:
    return RestoreRevisionUseCase(notes)


async def get_export_notes_use_case(
    notes: NoteRepository = Depends(get_note_repo),
) -> ExportNotesUseCase:
    return ExportNotesUseCase(notes)
