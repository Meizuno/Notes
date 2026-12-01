from collections.abc import AsyncIterator
from typing import Annotated

import orjson
from fastapi import APIRouter, Depends, Path, Query
from fastapi.responses import Response, StreamingResponse

from notes.auth.api.security import get_viewer, signed_in
from notes.shared.text import iso
from notes.vault.api.dependencies import (
    get_create_note_use_case,
    get_delete_note_use_case,
    get_delete_translation_use_case,
    get_language,
    get_list_backlinks_use_case,
    get_list_notes_use_case,
    get_list_revisions_use_case,
    get_read_note_use_case,
    get_read_related_use_case,
    get_read_revision_use_case,
    get_read_tree_use_case,
    get_restore_revision_use_case,
    get_save_translation_use_case,
    get_update_note_use_case,
)
from notes.vault.api.schemas import (
    BacklinkResponse,
    DeletedResponse,
    LanguageName,
    ListNotesQuery,
    NoteCreate,
    NoteResponse,
    NoteUpdate,
    RevisionResponse,
    RevisionSummaryResponse,
    TranslationBody,
    tree_json,
    visibility_of,
)
from notes.vault.models import UNSET, Criteria, NotePage, Visibility, make_snippet
from notes.vault.use_cases.create_note import CreateNoteCommand, CreateNoteUseCase
from notes.vault.use_cases.delete_note import DeleteNoteCommand, DeleteNoteUseCase
from notes.vault.use_cases.list_backlinks import (
    ListBacklinksCommand,
    ListBacklinksUseCase,
)
from notes.vault.use_cases.list_notes import ListNotesCommand, ListNotesUseCase
from notes.vault.use_cases.list_revisions import (
    ListRevisionsCommand,
    ListRevisionsUseCase,
)
from notes.vault.use_cases.read_note import ReadNoteCommand, ReadNoteUseCase
from notes.vault.use_cases.read_revision import (
    ReadRevisionCommand,
    ReadRevisionUseCase,
)
from notes.vault.use_cases.read_tree import ReadTreeCommand, ReadTreeUseCase
from notes.vault.use_cases.restore_revision import (
    RestoreRevisionCommand,
    RestoreRevisionUseCase,
)
from notes.vault.use_cases.tags import ReadRelatedCommand, ReadRelatedUseCase
from notes.vault.use_cases.translate_note import (
    DeleteTranslationCommand,
    DeleteTranslationUseCase,
    SaveTranslationCommand,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteCommand, UpdateNoteUseCase

router = APIRouter(prefix="/notes", tags=["notes"])


NDJSON_HEADERS = {
    "content-type": "application/x-ndjson; charset=utf-8",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
}


@router.get("")
async def list_notes(
    query: Annotated[ListNotesQuery, Query()],
    viewer: str | None = Depends(get_viewer),
    language: str | None = Depends(get_language),
    list_notes: ListNotesUseCase = Depends(get_list_notes_use_case),
) -> StreamingResponse:
    """The note list, streamed as NDJSON:

        {"meta":{"total":N,"hasMore":bool}}
        {"item":{"id","title","folder","updated_at","snippet"}}
        …

    Meta first, so the client can settle its loading state and pagination
    before cards begin; items newest-updated first, or for a search with
    title matches first (vault/repositories.py). Anonymous callers get
    PUBLIC notes only. Each note in the reader's language when it has a
    version in it (dependencies.get_language).
    """
    page = await list_notes.execute(
        ListNotesCommand(
            viewer=viewer,
            criteria=Criteria(
                search=query.search,
                folder=query.folder,
                limit=query.limit,
                offset=query.offset,
                language=language,
            ),
        )
    )
    return StreamingResponse(
        _ndjson(page, offset=query.offset, search=query.search),
        headers=NDJSON_HEADERS,
    )


async def _ndjson(page: NotePage, *, offset: int, search: str) -> AsyncIterator[bytes]:
    meta = {"total": page.total, "hasMore": offset + len(page.items) < page.total}
    yield orjson.dumps({"meta": meta}) + b"\n"
    # No pause between items. The Nuxt stream slept 30 ms after each one so
    # cards would cascade in; this client reads the whole page before it
    # draws, and the pause held a pooled connection for the length of the
    # stream — at ~40 requests a second it emptied the pool.
    for note in page.items:
        item = {
            "id": note.id,
            "title": note.title,
            "folder": note.folder,
            "updated_at": iso(note.updated_at),
            "snippet": make_snippet(note.content, search),
            "tags": list(note.tags),
            "status": note.status,
        }
        yield orjson.dumps({"item": item}) + b"\n"


@router.post("")
async def create_note(
    body: NoteCreate,
    viewer: str | None = Depends(get_viewer),
    create: CreateNoteUseCase = Depends(get_create_note_use_case),
) -> NoteResponse:
    """Creates a note owned by the caller. The body is checked before the
    session, as the Nuxt handler did: a bad body is 400 even anonymously."""
    note = await create.execute(
        CreateNoteCommand(
            owner=signed_in(viewer),
            title=body.title,
            content=body.content,
            folder=body.folder,
            description=body.description,
            visibility=Visibility(body.visibility),
            is_shared=body.is_shared,
            language=body.language,
            tags=tuple(body.tags),
            status=body.status,
        )
    )
    return NoteResponse.from_domain(note)


# Declared before /{key}, which would otherwise take "tree" as a slug.
@router.get("/tree")
async def read_tree(
    viewer: str | None = Depends(get_viewer),
    language: str | None = Depends(get_language),
    read_tree: ReadTreeUseCase = Depends(get_read_tree_use_case),
) -> Response:
    """Every visible note, oldest first: {id, slug, title, folder, created_at},
    titled in the reader's language where there is a version in it."""
    notes = await read_tree.execute(ReadTreeCommand(viewer, language))
    return Response(tree_json(notes), media_type="application/json")


@router.get("/{key}")
async def read_note(
    key: str,
    viewer: str | None = Depends(get_viewer),
    language: str | None = Depends(get_language),
    read: ReadNoteUseCase = Depends(get_read_note_use_case),
) -> NoteResponse:
    """By slug or UUID. No session needed: anonymous callers see PUBLIC notes
    and any note shared by link; anything else is 404, exactly as a missing
    one is. In the reader's language when the note has a version in it —
    `?lang=` asks for one — and as written otherwise."""
    note = await read.execute(
        ReadNoteCommand(viewer=viewer, key=key, by_link=True, language=language)
    )
    return NoteResponse.from_domain(note)


@router.get("/{key}/backlinks")
async def list_backlinks(
    key: str,
    viewer: str | None = Depends(get_viewer),
    language: str | None = Depends(get_language),
    backlinks: ListBacklinksUseCase = Depends(get_list_backlinks_use_case),
) -> list[BacklinkResponse]:
    """The notes that link to this one, by title:
    `[{id, slug, title, folder, context, link}]` — each titled in the
    reader's language, with the line its link is in (vault/links.py). Only
    the notes the reader may see are listed; a note they may not read is
    404, as GET /{key} answers, so its links say no more than it does."""
    found = await backlinks.execute(
        ListBacklinksCommand(viewer=viewer, key=key, by_link=True, language=language)
    )
    return [BacklinkResponse.from_domain(backlink) for backlink in found]


@router.put("/{key}")
async def update_note(
    key: str,
    body: NoteUpdate,
    viewer: str | None = Depends(get_viewer),
    update: UpdateNoteUseCase = Depends(get_update_note_use_case),
) -> NoteResponse:
    note = await update.execute(
        UpdateNoteCommand(
            viewer=signed_in(viewer),
            key=key,
            title=body.given("title"),
            content=body.given("content"),
            folder=body.given("folder"),
            description=body.given("description"),
            visibility=visibility_of(body.given("visibility")),
            is_shared=body.given("is_shared"),
            language=body.given("language"),
            tags=tags if (tags := body.given("tags")) is UNSET else tuple(tags),
            status=body.given("status"),
        )
    )
    return NoteResponse.from_domain(note)


@router.get("/{key}/related")
async def read_related(
    key: str,
    viewer: str | None = Depends(get_viewer),
    language: str | None = Depends(get_language),
    related: ReadRelatedUseCase = Depends(get_read_related_use_case),
) -> Response:
    """Notes sharing a tag with this one, the most in common first:
    {id, slug, title, folder, created_at}, as the tree has them."""
    notes = await related.execute(ReadRelatedCommand(viewer, key, language))
    return Response(tree_json(notes), media_type="application/json")


@router.put("/{key}/translations/{language}")
async def save_translation(
    key: str,
    language: Annotated[LanguageName, Path()],
    body: TranslationBody,
    viewer: str | None = Depends(get_viewer),
    save: SaveTranslationUseCase = Depends(get_save_translation_use_case),
) -> NoteResponse:
    """The note's version in `language`, written new or over the old one;
    answers with the note in that version. 409 language_taken in the note's
    own language, which PUT /{key} edits."""
    note = await save.execute(
        SaveTranslationCommand(
            viewer=signed_in(viewer),
            key=key,
            language=language,
            title=body.title,
            content=body.content,
            description=body.description,
        )
    )
    return NoteResponse.from_domain(note)


@router.delete("/{key}/translations/{language}")
async def delete_translation(
    key: str,
    language: Annotated[LanguageName, Path()],
    viewer: str | None = Depends(get_viewer),
    delete: DeleteTranslationUseCase = Depends(get_delete_translation_use_case),
) -> DeletedResponse:
    """Removes one version; the note and its others stay."""
    deleted = await delete.execute(
        DeleteTranslationCommand(viewer=signed_in(viewer), key=key, language=language)
    )
    return DeletedResponse(deleted=deleted)


@router.delete("/{key}")
async def delete_note(
    key: str,
    viewer: str | None = Depends(get_viewer),
    delete: DeleteNoteUseCase = Depends(get_delete_note_use_case),
) -> DeletedResponse:
    deleted = await delete.execute(DeleteNoteCommand(viewer=signed_in(viewer), key=key))
    return DeletedResponse(deleted=deleted)


# ── History ──────────────────────────────────────────────────────────────────
# Only for whoever may edit the note: 401 without a session, 404 for a note
# the viewer may not edit — one they cannot see, and one they can read but
# not change (another user's PRIVATE note shared by link), as PUT answers.


@router.get("/{key}/revisions")
async def list_revisions(
    key: str,
    lang: Annotated[LanguageName | None, Query()] = None,
    viewer: str | None = Depends(get_viewer),
    revisions: ListRevisionsUseCase = Depends(get_list_revisions_use_case),
) -> list[RevisionSummaryResponse]:
    """One version's history, newest first: `?lang=` names it — the note as
    written when it is the note's own language or absent, its version in
    that language otherwise, a deleted one included. Never the cookie: a
    history is asked for by version, not by preference."""
    user = signed_in(viewer)
    found = await revisions.execute(ListRevisionsCommand(user, key, lang))
    return [RevisionSummaryResponse.from_domain(revision, user) for revision in found]


@router.get("/{key}/revisions/{revision}")
async def read_revision(
    key: str,
    revision: int,
    viewer: str | None = Depends(get_viewer),
    read: ReadRevisionUseCase = Depends(get_read_revision_use_case),
) -> RevisionResponse:
    """One kept state in full; 404 when it is not this note's."""
    user = signed_in(viewer)
    found = await read.execute(ReadRevisionCommand(user, key, revision))
    return RevisionResponse.from_revision(found, user)


@router.post("/{key}/revisions/{revision}/restore")
async def restore_revision(
    key: str,
    revision: int,
    viewer: str | None = Depends(get_viewer),
    restore: RestoreRevisionUseCase = Depends(get_restore_revision_use_case),
) -> NoteResponse:
    """Puts the state back and answers with the note in that version, as PUT
    does. What it replaces is kept in the history first, so this can be
    undone; visibility and sharing stay as they are now."""
    note = await restore.execute(
        RestoreRevisionCommand(viewer=signed_in(viewer), key=key, revision=revision)
    )
    return NoteResponse.from_domain(note)
