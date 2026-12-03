"""The MCP tools ai-chat reads and writes the vault with.

Same five tools as the Nuxt app's server/utils/mcp/notes.ts — names,
descriptions, parameters and result JSON — and the input schemas spelled as
the Node SDK published them (zod-to-json-schema, draft-07), so a client sees
the tools/list it always has. One change on purpose: list_notes searches by
words rather than one substring, ranks title matches first and gives a few
excerpts, and its description says so — a model reads it to search well.

Added since: edit_note, for a change to part of a note without sending the
rest back, and a note's history (list_revisions, get_revision,
restore_revision); get_note can read one section.

Every tool calls a vault use case, never a repository: whatever the HTTP API
refuses, a tool refuses for the same reason. Every write is attributed in the
note's history to the caller and, when the call came with one, the API
token's name. The user is the caller the
endpoint resolved — an API token's owner, or a session's user — and is the
creator stamp on create and the boundary that keeps other users' PRIVATE
notes out of reach.

A caller with no token at all is anonymous (None): the reading tools in
ANONYMOUS_TOOLS, through the same use cases, which the visibility rule turns
into "PUBLIC only". Nothing else is offered to them or runs for them.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, ClassVar, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    StrictStr,
    ValidationError,
    model_validator,
)

from notes.mcp.guide import WRITING_GUIDE
from notes.shared.text import iso
from notes.vault.exceptions import (
    InvalidNote,
    LanguageTaken,
    NoteNotFound,
    RevisionNotFound,
    TitleRequired,
)
from notes.vault.models import (
    UNSET,
    Criteria,
    Note,
    RevisionSummary,
    TextEdit,
    Visibility,
    make_excerpts,
)
from notes.vault.sections import find_section, section_body
from notes.vault.use_cases.create_note import CreateNoteCommand, CreateNoteUseCase
from notes.vault.use_cases.delete_note import DeleteNoteCommand, DeleteNoteUseCase
from notes.vault.use_cases.edit_note import EditNoteCommand, EditNoteUseCase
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
from notes.vault.use_cases.restore_revision import (
    RestoreRevisionCommand,
    RestoreRevisionUseCase,
)
from notes.vault.use_cases.tags import ListTagsCommand, ListTagsUseCase
from notes.vault.use_cases.translate_note import (
    DeleteTranslationCommand,
    DeleteTranslationUseCase,
    SaveTranslationCommand,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteCommand, UpdateNoteUseCase

_SCHEMA_DIALECT = "http://json-schema.org/draft-07/schema#"

_VISIBILITY = {
    "type": "string",
    "enum": ["PRIVATE", "PROTECTED", "PUBLIC"],
    "description": (
        "Visibility tier. PRIVATE: only the creator can read. PROTECTED: any "
        "signed-in user can read (default). PUBLIC: anyone with the URL can read."
    ),
}
_NOTE_ID = {"type": "string", "description": "(required) Note UUID."}
_LANGUAGE = {"type": "string", "enum": ["en", "uk", "cs"]}
_TAGS = {
    "type": "array",
    "items": {"type": "string"},
    "description": (
        'Tags, e.g. ["ddd", "messaging"]: lower-cased, a leading # dropped, '
        "at most 20."
    ),
}
_STATUS = {"type": "string", "enum": ["draft", "ready", "archived"]}
_SECTION = {
    "type": "string",
    "description": (
        'A heading\'s text or its anchor: "Event Sourcing" or "event-sourcing".'
    ),
}
_REVISION = {
    "type": "integer",
    "description": "(required) Revision id, from list_revisions.",
}


def _object(
    properties: dict[str, Any], required: list[str] | None = None
) -> dict[str, Any]:
    schema: dict[str, Any] = {"type": "object", "properties": properties}
    if required:
        schema["required"] = required
    schema["additionalProperties"] = False
    schema["$schema"] = _SCHEMA_DIALECT
    return schema


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]


TOOL_SPECS: tuple[ToolSpec, ...] = (
    ToolSpec(
        name="list_notes",
        description=(
            "List or search notes in the vault. Optional `query` finds notes "
            "with every one of its words, in any order, in the title or content "
            "(case-insensitive); a word also finds the longer words it begins "
            '("kube" finds "Kubernetes"). Put a phrase in double quotes to find '
            "it word for word; a term with punctuation in it (user_id, node.js) "
            "is matched as written too. If no note has the words, they are "
            'looked for inside other words as well ("netes" finds "Kubernetes"). '
            "Notes with the words in the title come first, then the most "
            "recently updated. In `query`, #tag keeps the notes carrying that tag "
            "and status:draft (or ready, archived) those in that status. Optional "
            "`folder` is a slash-separated prefix "
            'that also includes nested folders (e.g. "Programming" matches notes '
            'in "Programming/Rust"). Returns items (id, title, folder, '
            "hasContent, updatedAt, visibility, tags, status, and snippet: up to "
            "three "
            "excerpts around the query's matches, or the beginning of the note), "
            "total count, and hasMore flag. Use get_note for full content. "
            "Default limit is 20."
        ),
        input_schema=_object(
            {
                "query": {
                    "type": "string",
                    "description": (
                        "Words to find, all of them, in any order; "
                        '"a quoted phrase" for exact wording. '
                        "Omit to list all notes, newest first."
                    ),
                },
                "folder": {
                    "type": "string",
                    "description": (
                        'Folder path prefix, e.g. "Programming" or '
                        '"Programming/Rust". Includes notes in subfolders.'
                    ),
                },
                "limit": {
                    "type": "integer",
                    "description": "Max items to return (default 20, max 100).",
                },
                "offset": {
                    "type": "integer",
                    "description": "Number of items to skip (default 0).",
                },
            }
        ),
    ),
    ToolSpec(
        name="get_note",
        description=(
            "Get full note by id. Returns title, description, content (CommonMark "
            "+ GFM markdown), folder path, visibility tier, and timestamps. Returns "
            "an error if the id is not found or refers to a PRIVATE note owned by "
            "another user. A note may have versions in other languages: pass "
            "`language` to read the one in it, if there is one. The result says "
            "which version it is (`language`), the language the note was written "
            "in (`original_language`) and every language it can be read in "
            "(`languages`). Pass `section` (a heading's text or anchor) to read "
            "only that part: the result then has `section` {heading, anchor, "
            "content} in place of `content`."
        ),
        input_schema=_object(
            {
                "id": _NOTE_ID,
                "language": {
                    **_LANGUAGE,
                    "description": "Version to read; the original if there is none.",
                },
                "section": _SECTION,
            },
            ["id"],
        ),
    ),
    ToolSpec(
        name="create_note",
        description=(
            "Create a new note. `title` is required. `content` is CommonMark + GFM "
            "markdown. `description` is an optional one- or two-sentence summary "
            "(max 500 chars). `folder` is a slash-separated path that nests folders "
            'implicitly (e.g. "Programming/Rust"); omit for a root-level note. '
            "`visibility` defaults to PROTECTED. `language` is the language it is "
            "written in (en, uk or cs), guessed from the text when omitted. `tags` "
            "say what it is about across folders; `status` is draft, ready or "
            "archived. Returns the new note's id and metadata."
        ),
        input_schema=_object(
            {
                "title": {
                    "type": "string",
                    "minLength": 1,
                    "description": "(required) Note title.",
                },
                "content": {
                    "type": "string",
                    "description": (
                        "Markdown body: CommonMark + GFM, plus ```chart blocks, "
                        "links to other notes as [text](/slug) and folding "
                        "headings — see writing_guide. Omit for an empty note."
                    ),
                },
                "description": {
                    "type": "string",
                    "maxLength": 500,
                    "description": "Short summary surfaced in list / search contexts.",
                },
                "folder": {
                    "type": "string",
                    "description": (
                        'Folder path, slash-separated (e.g. "Programming/Rust"). '
                        "Omit for root."
                    ),
                },
                "visibility": _VISIBILITY,
                "language": {**_LANGUAGE, "description": "Language it is written in."},
                "tags": _TAGS,
                "status": _STATUS,
            },
            ["title"],
        ),
    ),
    ToolSpec(
        name="update_note",
        description=(
            "Update a note by id. Any provided field is set; omitted fields are "
            "left unchanged. Pass `folder: null` or `description: null` to clear "
            "those fields. Returns the updated note. Errors if the id is not "
            "found, soft-deleted, or refers to a PRIVATE note owned by another user. "
            "Edits the note as written; a version in another language is written "
            "with set_translation. `language` corrects the language the note is "
            "written in. `tags` replaces the note's tags; `status: null` clears "
            "its status. To change part of the content, use edit_note instead: "
            "it sends only the change."
        ),
        input_schema=_object(
            {
                "id": _NOTE_ID,
                "title": {
                    "type": "string",
                    "minLength": 1,
                    "description": "New title.",
                },
                "content": {
                    "type": "string",
                    "description": (
                        "New markdown body (replaces existing content); see "
                        "writing_guide for charts, links and folds."
                    ),
                },
                "description": {
                    "anyOf": [{"type": "string", "maxLength": 500}, {"type": "null"}],
                    "description": "New summary, or null to clear.",
                },
                "folder": {
                    "type": ["string", "null"],
                    "description": "New folder path, or null to move to root.",
                },
                "visibility": _VISIBILITY,
                "language": {
                    **_LANGUAGE,
                    "description": "The language the note is written in.",
                },
                "tags": _TAGS,
                "status": {"anyOf": [_STATUS, {"type": "null"}]},
            },
            ["id"],
        ),
    ),
    ToolSpec(
        name="delete_note",
        description=(
            "Soft-delete a note by id. The row stays in the database with "
            "is_deleted=true and disappears from every read endpoint, but can be "
            "recovered manually if needed. Errors if the id is not found, already "
            "deleted, or refers to a PRIVATE note owned by another user."
        ),
        input_schema=_object({"id": _NOTE_ID}, ["id"]),
    ),
    ToolSpec(
        name="list_tags",
        description=(
            "Every tag on a note you can read, with how many notes carry it, most "
            "used first. Find a tag's notes with list_notes and query \"#tag\"."
        ),
        input_schema=_object({}),
    ),
    ToolSpec(
        name="set_translation",
        description=(
            "Write a note's version in another language — new, or replacing the "
            "one there is. `title` is required; `content` is the markdown in "
            "that language, `description` an optional summary. Folder, "
            "visibility and sharing stay the note's. A reader whose interface is "
            "in that language is shown this version; anyone else the original. "
            "Errors in the note's own language (edit that with update_note). "
            "Returns the version's id, language, title and every language the "
            "note now has."
        ),
        input_schema=_object(
            {
                "id": _NOTE_ID,
                "language": {**_LANGUAGE, "description": "(required) Its language."},
                "title": {
                    "type": "string",
                    "minLength": 1,
                    "description": "(required) Title in that language.",
                },
                "content": {
                    "type": "string",
                    "description": (
                        "Markdown body in that language; see writing_guide."
                    ),
                },
                "description": {
                    "type": "string",
                    "maxLength": 500,
                    "description": "Short summary in that language.",
                },
            },
            ["id", "language", "title"],
        ),
    ),
    ToolSpec(
        name="delete_translation",
        description=(
            "Remove a note's version in one language; the note and its other "
            "versions stay. Errors if the note or that version is not there."
        ),
        input_schema=_object(
            {
                "id": _NOTE_ID,
                "language": {**_LANGUAGE, "description": "(required) Its language."},
            },
            ["id", "language"],
        ),
    ),
    ToolSpec(
        name="list_backlinks",
        description=(
            "List the notes that link to a note by id: every note you can read "
            "with a markdown or HTML link to this note's URL (/<slug>, or its id) "
            "in its text or in any of its language versions. A link written "
            "inside code does not count, nor a note's link to itself. Returns "
            "items (id, title, folder, and context: the sentence the link is in, "
            "as plain text with the link's own words kept), ordered by title; "
            "items is empty when nothing links to the note. Errors if the id is "
            "not found or refers to a PRIVATE note owned by another user. Use "
            "get_note to read one of them in full."
        ),
        input_schema=_object({"id": _NOTE_ID}, ["id"]),
    ),
    ToolSpec(
        name="edit_note",
        description=(
            "Change part of a note without sending all of it; prefer it to "
            "update_note for anything short of a rewrite. `edits` are exact "
            "replacements {old_text, new_text}, made in order: each old_text "
            "must occur exactly once (copy it from get_note, white space "
            "included). If one matches 0 or several times, the call fails, "
            "says which, and changes nothing. `section` (a heading's text or "
            "anchor) with `replace_section` rewrites everything under that "
            "heading; `append` adds markdown at the end of `section`, or of the "
            "note without one — for logs and journals. `title` renames it. "
            "`language` edits that version instead of the note as written. "
            "Returns id, language, title and updated_at."
        ),
        input_schema=_object(
            {
                "id": _NOTE_ID,
                "language": {
                    **_LANGUAGE,
                    "description": "Version to edit; omit for the note as written.",
                },
                "edits": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "old_text": {
                                "type": "string",
                                "minLength": 1,
                                "description": "Exact text, found once.",
                            },
                            "new_text": {
                                "type": "string",
                                "description": 'What replaces it; "" deletes it.',
                            },
                        },
                        "required": ["old_text", "new_text"],
                        "additionalProperties": False,
                    },
                    "description": "Exact replacements, made in order.",
                },
                "section": _SECTION,
                "replace_section": {
                    "type": "string",
                    "description": (
                        "New markdown for everything under `section`'s heading; "
                        "the heading line stays."
                    ),
                },
                "append": {
                    "type": "string",
                    "description": (
                        "Markdown added at the end of `section`, or of the note."
                    ),
                },
                "title": {
                    "type": "string",
                    "minLength": 1,
                    "description": "New title.",
                },
            },
            ["id"],
        ),
    ),
    ToolSpec(
        name="list_revisions",
        description=(
            "A note's history, newest first: each earlier state a change "
            "replaced (up to 100 per version). Items: id, created_at (when it "
            "was replaced), author, via (web, or token: the API token named in "
            "`token`), language, title, size (characters). `language` lists "
            "that version's history instead of the note as written. Read one "
            "with get_revision; put it back with restore_revision. Errors if "
            "you may not edit the note."
        ),
        input_schema=_object(
            {
                "id": _NOTE_ID,
                "language": {
                    **_LANGUAGE,
                    "description": "Version; omit for the note as written.",
                },
            },
            ["id"],
        ),
    ),
    ToolSpec(
        name="get_revision",
        description=(
            "One earlier state of a note, from list_revisions: title, "
            "description and content, and for the note as written its folder, "
            "tags, status and visibility then."
        ),
        input_schema=_object(
            {"id": _NOTE_ID, "revision": _REVISION}, ["id", "revision"]
        ),
    ),
    ToolSpec(
        name="restore_revision",
        description=(
            "Put an earlier state of a note back, from list_revisions: its "
            "title, description and content, and the folder, tags and status. "
            "Visibility and sharing stay as they are. The state it replaces is "
            "kept in the history, so a restore can be undone. Returns id, "
            "language, title and updated_at."
        ),
        input_schema=_object(
            {"id": _NOTE_ID, "revision": _REVISION}, ["id", "revision"]
        ),
    ),
    ToolSpec(
        name="writing_guide",
        description=(
            "How to write a note's content in this vault: the Markdown it "
            "draws, chart blocks (line, bar, area, pie, scatter from CSV), "
            "mermaid diagrams (flowchart, sequence), footnotes for sources, "
            "callouts (note, tip, important, warning, caution), math in TeX, "
            "links between notes that become backlinks, folding headings, "
            "tasks, the HTML allowed, and what tags, status and language are "
            "for. Read it before writing anything beyond plain text."
        ),
        input_schema=_object({}),
    ),
)


# What a caller without a token may run: reading, and how to write well. Not
# the history — only whoever may edit a note may read it, so for anonymous it
# would only ever say "not found".
ANONYMOUS_TOOLS: frozenset[str] = frozenset(
    {"list_notes", "get_note", "list_tags", "list_backlinks", "writing_guide"}
)


def tools_for(user_id: str | None) -> tuple[ToolSpec, ...]:
    """The tools a caller is shown: all of them, or anonymous's."""
    if user_id is not None:
        return TOOL_SPECS
    return tuple(spec for spec in TOOL_SPECS if spec.name in ANONYMOUS_TOOLS)


# ── Arguments ────────────────────────────────────────────────────────────────

VisibilityName = Literal["PRIVATE", "PROTECTED", "PUBLIC"]
LanguageName = Literal["en", "uk", "cs"]
StatusName = Literal["draft", "ready", "archived"]


class _Arguments(BaseModel):
    """A zod object, as the tools declared theirs: unknown keys dropped, and
    an explicit null refused except where `.nullable()` allowed one."""

    model_config = ConfigDict(extra="ignore")
    NULLABLE: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def _no_stray_nulls(cls, data: Any) -> Any:
        if isinstance(data, Mapping):
            for key, value in data.items():
                if (
                    value is None
                    and key in cls.model_fields
                    and key not in cls.NULLABLE
                ):
                    raise ValueError(f"{key}: Expected a value, received null")
        return data


class ListNotesArguments(_Arguments):
    query: StrictStr | None = None
    folder: StrictStr | None = None
    limit: StrictInt | None = None
    offset: StrictInt | None = None


class _Empty(_Arguments):
    """A tool that takes nothing."""


class NoteIdArguments(_Arguments):
    id: StrictStr


class GetNoteArguments(NoteIdArguments):
    language: LanguageName | None = None
    section: StrictStr | None = None


class TextEditArguments(_Arguments):
    old_text: StrictStr = Field(min_length=1)
    new_text: StrictStr


class EditNoteArguments(_Arguments):
    id: StrictStr
    language: LanguageName | None = None
    edits: list[TextEditArguments] | None = None
    section: StrictStr | None = None
    replace_section: StrictStr | None = None
    append: StrictStr | None = None
    title: StrictStr | None = Field(default=None, min_length=1)


class RevisionsArguments(_Arguments):
    id: StrictStr
    language: LanguageName | None = None


class RevisionArguments(_Arguments):
    id: StrictStr
    revision: StrictInt


class TranslationArguments(_Arguments):
    id: StrictStr
    language: LanguageName
    title: StrictStr = Field(min_length=1)
    content: StrictStr | None = None
    description: StrictStr | None = Field(default=None, max_length=500)


class TranslationIdArguments(_Arguments):
    id: StrictStr
    language: LanguageName


class CreateNoteArguments(_Arguments):
    title: StrictStr = Field(min_length=1)
    content: StrictStr | None = None
    description: StrictStr | None = Field(default=None, max_length=500)
    folder: StrictStr | None = None
    visibility: VisibilityName | None = None
    language: LanguageName | None = None
    tags: list[StrictStr] | None = None
    status: StatusName | None = None


class UpdateNoteArguments(_Arguments):
    NULLABLE: ClassVar[frozenset[str]] = frozenset({"description", "folder", "status"})

    id: StrictStr
    title: StrictStr | None = Field(default=None, min_length=1)
    content: StrictStr | None = None
    description: StrictStr | None = Field(default=None, max_length=500)
    folder: StrictStr | None = None
    visibility: VisibilityName | None = None
    language: LanguageName | None = None
    tags: list[StrictStr] | None = None
    status: StatusName | None = None

    def given(self, name: str) -> Any:
        return getattr(self, name) if name in self.model_fields_set else UNSET


# ── Calling them ─────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class VaultTools:
    """The use cases a tool call may reach, built per call by the endpoint."""

    list_notes: ListNotesUseCase
    read_note: ReadNoteUseCase
    create_note: CreateNoteUseCase
    update_note: UpdateNoteUseCase
    delete_note: DeleteNoteUseCase
    save_translation: SaveTranslationUseCase
    delete_translation: DeleteTranslationUseCase
    list_tags: ListTagsUseCase
    list_backlinks: ListBacklinksUseCase
    edit_note: EditNoteUseCase
    list_revisions: ListRevisionsUseCase
    read_revision: ReadRevisionUseCase
    restore_revision: RestoreRevisionUseCase


class ToolCallRefused(Exception):
    """A call the SDK would have refused before running anything: an unknown
    tool, or arguments that do not fit its schema. The message is what the
    Node SDK put in its error result."""


NOT_FOUND = {"error": "Note not found"}
TITLE_REQUIRED = {"error": "Title is required"}


async def call_tool(
    name: str,
    arguments: Mapping[str, Any] | None,
    user_id: str | None,
    vault: VaultTools,
    *,
    token: str | None = None,
) -> Any:
    """Run one tool and return the JSON value its text result carries.

    `user_id` None is a caller without a token: only ANONYMOUS_TOOLS run.
    `token` is the name of the API token the call came with, None for a
    session: every write is attributed to it in the note's history."""
    given = dict(arguments or {})
    try:
        reading = await _read(name, given, user_id, vault)
        if reading is not _NOT_READING:
            return reading
        if user_id is None:
            if any(spec.name == name for spec in TOOL_SPECS):
                raise ToolCallRefused(
                    f"MCP error -32602: Tool {name} needs an API token: without "
                    "one, only the public notes can be read"
                )
            raise ToolCallRefused(f"MCP error -32602: Tool {name} not found")
        if name == "create_note":
            return await _create_note(
                CreateNoteArguments.model_validate(given), user_id, vault
            )
        if name == "update_note":
            return await _update_note(
                UpdateNoteArguments.model_validate(given), user_id, vault, token
            )
        if name == "delete_note":
            return await _delete_note(
                NoteIdArguments.model_validate(given), user_id, vault
            )
        if name == "set_translation":
            return await _set_translation(
                TranslationArguments.model_validate(given), user_id, vault, token
            )
        if name == "delete_translation":
            return await _delete_translation(
                TranslationIdArguments.model_validate(given), user_id, vault, token
            )
        if name == "edit_note":
            return await _edit_note(
                EditNoteArguments.model_validate(given), user_id, vault, token
            )
        if name == "list_revisions":
            return await _list_revisions(
                RevisionsArguments.model_validate(given), user_id, vault
            )
        if name == "get_revision":
            return await _get_revision(
                RevisionArguments.model_validate(given), user_id, vault
            )
        if name == "restore_revision":
            return await _restore_revision(
                RevisionArguments.model_validate(given), user_id, vault, token
            )
    except ValidationError as invalid:
        problems = "; ".join(
            f"{'.'.join(str(p) for p in error['loc']) or '(arguments)'}: {error['msg']}"
            for error in invalid.errors()
        )
        raise ToolCallRefused(
            f"MCP error -32602: Input validation error: Invalid arguments for tool "
            f"{name}: {problems}"
        ) from invalid
    raise ToolCallRefused(f"MCP error -32602: Tool {name} not found")


# What _read answers for a tool that is not one of its own.
_NOT_READING: Any = object()


async def _read(
    name: str, given: dict[str, Any], user_id: str | None, vault: VaultTools
) -> Any:
    """The tools that only read — anonymous's (ANONYMOUS_TOOLS) — or
    _NOT_READING for any other name. Its ValidationError is call_tool's to
    turn into the refusal."""
    if name == "list_notes":
        return await _list_notes(
            ListNotesArguments.model_validate(given), user_id, vault
        )
    if name == "get_note":
        return await _get_note(GetNoteArguments.model_validate(given), user_id, vault)
    if name == "writing_guide":
        _Empty.model_validate(given)
        return WRITING_GUIDE
    if name == "list_tags":
        _Empty.model_validate(given)
        counts = await vault.list_tags.execute(ListTagsCommand(user_id))
        return {"tags": [{"tag": tag, "notes": notes} for tag, notes in counts]}
    if name == "list_backlinks":
        return await _list_backlinks(
            NoteIdArguments.model_validate(given), user_id, vault
        )
    return _NOT_READING


async def _list_notes(
    args: ListNotesArguments, user_id: str | None, vault: VaultTools
) -> Any:
    # The Nuxt tool passed these to Prisma unclamped below; a negative take
    # reversed the page there. Here they are bounded.
    limit = max(0, min(args.limit if args.limit is not None else 20, 100))
    offset = max(0, args.offset or 0)
    page = await vault.list_notes.execute(
        ListNotesCommand(
            viewer=user_id,
            criteria=Criteria(
                search=args.query or "",
                folder=args.folder or "",
                limit=limit,
                offset=offset,
            ),
        )
    )
    return {
        "items": [
            {
                "id": note.id,
                "title": note.title,
                "folder": note.folder,
                "visibility": note.visibility.value,
                "hasContent": len(note.content) > 0,
                "snippet": make_excerpts(note.content, args.query),
                "updatedAt": iso(note.updated_at),
                "languages": list(note.languages),
                "tags": list(note.tags),
                "status": note.status,
            }
            for note in page.items
        ],
        "total": page.total,
        "hasMore": offset + len(page.items) < page.total,
    }


async def _get_note(
    args: GetNoteArguments, user_id: str | None, vault: VaultTools
) -> Any:
    try:
        note = await vault.read_note.execute(
            ReadNoteCommand(viewer=user_id, key=args.id, language=args.language)
        )
    except NoteNotFound:
        return NOT_FOUND
    if args.section is not None:
        return _section_of(note, args.section)
    return {
        "id": note.id,
        "slug": note.slug,
        "title": note.title,
        "folder": note.folder,
        "description": note.description,
        "content": note.content,
        "visibility": note.visibility.value,
        "is_shared": note.is_shared,
        "created_at": iso(note.created_at),
        "updated_at": iso(note.updated_at),
        "language": note.language,
        "original_language": note.original_language,
        "languages": list(note.languages),
        "tags": list(note.tags),
        "status": note.status,
    }


async def _create_note(
    args: CreateNoteArguments, user_id: str, vault: VaultTools
) -> Any:
    try:
        note = await vault.create_note.execute(
            CreateNoteCommand(
                owner=user_id,
                title=args.title,
                content=args.content or "",
                folder=args.folder,
                description=args.description,
                visibility=Visibility(args.visibility or "PROTECTED"),
                language=args.language,
                tags=tuple(args.tags or ()),
                status=args.status,
            )
        )
    except TitleRequired:
        return TITLE_REQUIRED
    except InvalidNote as invalid:
        return {"error": invalid.message}
    return {
        "id": note.id,
        "title": note.title,
        "description": note.description,
        "folder": note.folder,
        "visibility": note.visibility.value,
        "created_at": iso(note.created_at),
        "updated_at": iso(note.updated_at),
        "language": note.language,
        "tags": list(note.tags),
        "status": note.status,
    }


async def _update_note(
    args: UpdateNoteArguments, user_id: str, vault: VaultTools, token: str | None
) -> Any:
    visibility = args.given("visibility")
    try:
        note = await vault.update_note.execute(
            UpdateNoteCommand(
                viewer=user_id,
                key=args.id,
                title=args.given("title"),
                content=args.given("content"),
                folder=args.given("folder"),
                description=args.given("description"),
                visibility=UNSET if visibility is UNSET else Visibility(visibility),
                language=args.given("language"),
                tags=tags if (tags := args.given("tags")) is UNSET else tuple(tags),
                status=args.given("status"),
                token=token,
            )
        )
    except NoteNotFound:
        return NOT_FOUND
    except TitleRequired:
        return TITLE_REQUIRED
    except LanguageTaken as taken:
        return {"error": taken.message}
    except InvalidNote as invalid:
        return {"error": invalid.message}
    return {
        "id": note.id,
        "title": note.title,
        "description": note.description,
        "folder": note.folder,
        "visibility": note.visibility.value,
        "updated_at": iso(note.updated_at),
    }


async def _delete_note(args: NoteIdArguments, user_id: str, vault: VaultTools) -> Any:
    try:
        deleted = await vault.delete_note.execute(
            DeleteNoteCommand(viewer=user_id, key=args.id)
        )
    except NoteNotFound:
        return NOT_FOUND
    return {"deleted": deleted}


async def _set_translation(
    args: TranslationArguments, user_id: str, vault: VaultTools, token: str | None
) -> Any:
    try:
        note = await vault.save_translation.execute(
            SaveTranslationCommand(
                viewer=user_id,
                key=args.id,
                language=args.language,
                title=args.title,
                content=args.content or "",
                description=args.description,
                token=token,
            )
        )
    except NoteNotFound:
        return NOT_FOUND
    except TitleRequired:
        return TITLE_REQUIRED
    except LanguageTaken as taken:
        return {"error": f"{taken.message}; edit it with update_note"}
    return {
        "id": note.id,
        "language": note.language,
        "title": note.title,
        "description": note.description,
        "updated_at": iso(note.updated_at),
        "languages": list(note.languages),
    }


async def _delete_translation(
    args: TranslationIdArguments, user_id: str, vault: VaultTools, token: str | None
) -> Any:
    try:
        deleted = await vault.delete_translation.execute(
            DeleteTranslationCommand(
                viewer=user_id, key=args.id, language=args.language, token=token
            )
        )
    except NoteNotFound:
        return NOT_FOUND
    return {"deleted": deleted}


async def _list_backlinks(
    args: NoteIdArguments, user_id: str | None, vault: VaultTools
) -> Any:
    try:
        found = await vault.list_backlinks.execute(
            ListBacklinksCommand(viewer=user_id, key=args.id)
        )
    except NoteNotFound:
        return NOT_FOUND
    return {
        "items": [
            {
                "id": backlink.id,
                "title": backlink.title,
                "folder": backlink.folder,
                "context": backlink.context,
            }
            for backlink in found
        ]
    }


def _section_of(note: Note, wanted: str) -> Any:
    """get_note's answer for one section: the heading line as written, its
    anchor, and what is under it — never under `content`, so it cannot be
    mistaken for the whole text and sent back to update_note as one."""
    try:
        section = find_section(note.content, wanted)
    except InvalidNote as missing:
        return {"error": missing.message}
    heading_line = note.content[section.start : section.body].rstrip("\n")
    return {
        "id": note.id,
        "slug": note.slug,
        "title": note.title,
        "language": note.language,
        "updated_at": iso(note.updated_at),
        "section": {
            "heading": heading_line,
            "anchor": section.heading.anchor,
            "content": section_body(note.content, section),
        },
    }


def _written(note: Note) -> dict[str, Any]:
    """What a partial write answers with: enough to say which version it was
    and that it took, none of the text."""
    return {
        "id": note.id,
        "language": note.language,
        "title": note.title,
        "updated_at": iso(note.updated_at),
    }


async def _edit_note(
    args: EditNoteArguments, user_id: str, vault: VaultTools, token: str | None
) -> Any:
    try:
        note = await vault.edit_note.execute(
            EditNoteCommand(
                viewer=user_id,
                key=args.id,
                language=args.language,
                edits=tuple(
                    TextEdit(edit.old_text, edit.new_text) for edit in args.edits or ()
                ),
                section=args.section,
                replace_section=args.replace_section,
                append=args.append,
                title=args.title,
                token=token,
            )
        )
    except NoteNotFound:
        return NOT_FOUND
    except TitleRequired:
        return TITLE_REQUIRED
    except (InvalidNote, LanguageTaken) as refused:
        return {"error": refused.message}
    return _written(note)


def _revision_row(revision: RevisionSummary) -> dict[str, Any]:
    return {
        "id": revision.id,
        "created_at": iso(revision.created_at),
        "author": revision.author,
        "via": revision.via,
        "token": revision.token,
        "language": revision.language,
        "title": revision.title,
        "size": revision.size,
    }


async def _list_revisions(
    args: RevisionsArguments, user_id: str, vault: VaultTools
) -> Any:
    try:
        found = await vault.list_revisions.execute(
            ListRevisionsCommand(user_id, args.id, args.language)
        )
    except NoteNotFound:
        return NOT_FOUND
    return {"items": [_revision_row(revision) for revision in found]}


async def _get_revision(
    args: RevisionArguments, user_id: str, vault: VaultTools
) -> Any:
    try:
        revision = await vault.read_revision.execute(
            ReadRevisionCommand(user_id, args.id, args.revision)
        )
    except NoteNotFound:
        return NOT_FOUND
    except RevisionNotFound as missing:
        return {"error": missing.message}
    return {
        **_revision_row(revision),
        "description": revision.description,
        "content": revision.content,
        "folder": revision.folder,
        "tags": None if revision.tags is None else list(revision.tags),
        "status": revision.status,
        "visibility": (
            None if revision.visibility is None else revision.visibility.value
        ),
    }


async def _restore_revision(
    args: RevisionArguments, user_id: str, vault: VaultTools, token: str | None
) -> Any:
    try:
        note = await vault.restore_revision.execute(
            RestoreRevisionCommand(user_id, args.id, args.revision, token=token)
        )
    except NoteNotFound:
        return NOT_FOUND
    except RevisionNotFound as missing:
        return {"error": missing.message}
    except TitleRequired:
        return TITLE_REQUIRED
    except (InvalidNote, LanguageTaken) as refused:
        return {"error": refused.message}
    return _written(note)
