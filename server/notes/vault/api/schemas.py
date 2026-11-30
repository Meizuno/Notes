"""The note's wire shapes — requests as the Nuxt app's zod schemas took them
(shared/schemas/note.ts), responses as its handlers answered.

Strict types where zod was strict: a number is not a title, "true" is not a
boolean. Unknown keys are dropped, as a zod object drops them.
"""

import math
from collections.abc import Iterable
from typing import Annotated, Any, Literal

import orjson
from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    StrictStr,
    field_validator,
)

from notes.shared.text import iso, js_length, trim
from notes.vault.graph import Graph
from notes.vault.models import (
    UNSET,
    Backlink,
    Note,
    NoteSummary,
    Revision,
    RevisionSummary,
    Unset,
    Visibility,
)

VisibilityName = Literal["PRIVATE", "PROTECTED", "PUBLIC"]
# models.LANGUAGES, spelled for the validator (a test holds the two equal).
LanguageName = Literal["en", "uk", "cs"]
# models.STATUSES, spelled for the validator (a test holds the two equal).
StatusName = Literal["draft", "ready", "archived"]


def _title(value: str) -> str:
    value = trim(value)
    if not value:
        raise ValueError("Title is required")
    if js_length(value) > 300:
        raise ValueError("Too big: expected string to have <=300 characters")
    return value


def _optional_text(value: str | None) -> str | None:
    """Trimmed and capped at 500. Empty is allowed here; collapsing it to
    null is the use case's business, as it was the service's."""
    if value is None:
        return None
    value = trim(value)
    if js_length(value) > 500:
        raise ValueError("Too big: expected string to have <=500 characters")
    return value


class NoteCreate(BaseModel):
    """POST /api/notes — createNoteSchema."""

    model_config = ConfigDict(extra="ignore")

    title: StrictStr
    content: StrictStr = ""
    folder: StrictStr | None = None
    description: StrictStr | None = None
    visibility: VisibilityName = "PROTECTED"
    # The language it is written in; guessed from the text when absent.
    language: LanguageName | None = None
    # Cleaned by the use case (models.tags_from): "#DDD" is the tag ddd.
    tags: list[StrictStr] = []
    status: StatusName | None = None
    # "Anyone with the link can read". Forced true for PUBLIC downstream,
    # whatever is sent here.
    is_shared: StrictBool = False

    _clean_title = field_validator("title")(_title)
    _clean_text = field_validator("folder", "description")(_optional_text)


class NoteUpdate(BaseModel):
    """PUT /api/notes/{key} — updateNoteSchema. Every field optional; only
    the keys present are written, so omission means "leave unchanged". Only
    folder and description take an explicit null (clear it)."""

    model_config = ConfigDict(extra="ignore")

    title: StrictStr | None = None
    content: StrictStr | None = None
    folder: StrictStr | None = None
    description: StrictStr | None = None
    visibility: VisibilityName | None = None
    is_shared: StrictBool | None = None
    # The original's language; a translation has its own route.
    language: LanguageName | None = None
    tags: list[StrictStr] | None = None
    # null clears it: a note may stand nowhere in particular.
    status: StatusName | None = None

    @field_validator(
        "title",
        "content",
        "visibility",
        "is_shared",
        "language",
        "tags",
        mode="before",
    )
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        # Only reached when the key was sent: an explicit null is refused
        # where zod's `.optional()` (without `.nullable()`) refused it.
        if value is None:
            raise ValueError("Invalid input: expected a value, received null")
        return value

    @field_validator("title")
    @classmethod
    def _clean_title(cls, value: str | None) -> str | None:
        return None if value is None else _title(value)

    _clean_text = field_validator("folder", "description")(_optional_text)

    def given(self, name: str) -> Any:
        """The field's value if it was sent, else UNSET."""
        return getattr(self, name) if name in self.model_fields_set else UNSET


def _js_number(value: Any) -> Any:
    """`z.coerce.number().int()` on a query string: JavaScript's Number(),
    then "must be an integer". An empty value is 0, as Number('') is."""
    if isinstance(value, bool):
        raise ValueError("Invalid input: expected number")
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        number = value
    else:
        text = trim(str(value))
        if text == "":
            return 0
        try:
            number = float(text)
        except ValueError:
            raise ValueError("Invalid input: expected number, received NaN") from None
    if math.isnan(number) or math.isinf(number) or not number.is_integer():
        raise ValueError("Invalid input: expected int, received number")
    return int(number)


class ListNotesQuery(BaseModel):
    """GET /api/notes — listNotesQuerySchema."""

    model_config = ConfigDict(extra="ignore")

    search: Annotated[str, BeforeValidator(lambda v: trim(str(v)))] = ""
    folder: Annotated[str, BeforeValidator(lambda v: trim(str(v)))] = ""
    limit: Annotated[int, BeforeValidator(_js_number), Field(ge=1, le=100)] = 20
    offset: Annotated[int, BeforeValidator(_js_number), Field(ge=0)] = 0


class NoteResponse(BaseModel):
    """A note as GET, POST and PUT answer it: the wire Note plus created_at.
    Key order is the Nuxt app's NOTE_SELECT."""

    id: str
    slug: str
    title: str
    folder: str | None
    description: str | None
    content: str
    visibility: VisibilityName
    is_shared: bool
    created_at: str
    updated_at: str
    # The version this is, the note's own language, and every language it
    # can be read in — the original's first.
    language: str
    original_language: str
    languages: list[str]
    tags: list[str]
    status: str | None

    @classmethod
    def from_domain(cls, note: Note) -> "NoteResponse":
        return cls(
            id=note.id,
            slug=note.slug,
            title=note.title,
            folder=note.folder,
            description=note.description,
            content=note.content,
            visibility=note.visibility.value,
            is_shared=note.is_shared,
            created_at=iso(note.created_at),
            updated_at=iso(note.updated_at),
            language=note.language,
            original_language=note.original_language,
            languages=list(note.languages),
            tags=list(note.tags),
            status=note.status,
        )


class BacklinkResponse(BaseModel):
    """A row of GET /api/notes/{key}/backlinks: a note that links to this
    one, titled in the reader's language, and the line its link is in.

    `link` is where the link's own words are in `context`, [start, end), in
    UTF-16 code units — JavaScript's string indexes, so the client can cut
    the words out to mark them whatever the text holds.
    """

    id: str
    slug: str
    title: str
    folder: str | None
    context: str
    link: tuple[int, int]

    @classmethod
    def from_domain(cls, backlink: Backlink) -> "BacklinkResponse":
        start, end = backlink.link
        context = backlink.context
        return cls(
            id=backlink.id,
            slug=backlink.slug,
            title=backlink.title,
            folder=backlink.folder,
            context=context,
            link=(js_length(context[:start]), js_length(context[:end])),
        )


class TranslationBody(BaseModel):
    """A version of a note in another language: the language is the path's.
    Folder, visibility and sharing are the note's, and are not here."""

    title: StrictStr
    content: StrictStr = ""
    description: StrictStr | None = None

    _clean_title = field_validator("title")(_title)
    _clean_text = field_validator("description")(_optional_text)


class DeletedResponse(BaseModel):
    """`{"deleted": key}` — the key exactly as the caller sent it."""

    deleted: str


class EdgeResponse(BaseModel):
    """An edge of the graph, as the prompt endpoint still models it."""

    source: str
    target: str


# The tree and the graph are written as plain dicts by orjson, not through a
# pydantic model per entry. They are the two largest answers — one entry per
# visible note — and for a vault of a couple of thousand notes the models and
# their validation were most of the request's CPU (40 to 55 ms a request, against
# ~5 now). The shapes are a handful of plain fields; the key order below is
# the contract's, and tests/vault/test_wire_shapes.py holds it to the models
# these replaced.


def tree_json(notes: Iterable[NoteSummary]) -> bytes:
    """GET /api/notes/tree: `[{id, slug, title, folder, created_at}]`."""
    return orjson.dumps(
        [
            {
                "id": note.id,
                "slug": note.slug,
                "title": note.title,
                "folder": note.folder,
                "created_at": iso(note.created_at),
            }
            for note in notes
        ]
    )


def graph_json(graph: Graph) -> bytes:
    """GET /api/graph: `{nodes, edges}`. A note node carries `slug`, which
    drives its /<slug> link; a folder node has no such key at all — not a
    null."""
    nodes: list[dict[str, object]] = []
    for node in graph.nodes:
        if node.type == "note":
            nodes.append(
                {
                    "id": node.id,
                    "slug": node.slug or "",
                    "title": node.title,
                    "type": "note",
                    "folder": node.folder,
                    "links": node.links,
                }
            )
        else:
            nodes.append(
                {
                    "id": node.id,
                    "title": node.title,
                    "type": "folder",
                    "folder": node.folder,
                    "links": node.links,
                }
            )
    edges = [{"source": edge.source, "target": edge.target} for edge in graph.edges]
    return orjson.dumps({"nodes": nodes, "edges": edges})


def visibility_of(name: VisibilityName | Unset | None) -> Visibility | Unset:
    if name is None or name is UNSET:
        return UNSET
    return Visibility(name)


class RevisionSummaryResponse(BaseModel):
    """A row of GET /api/notes/{key}/revisions: a state of the version that
    a change replaced, newest first.

    `created_at` is when that change was made; `author` who made it (their
    name, or their e-mail, null when the vault does not know them) and
    `yours` whether it was the reader; `via` how — "web" in the app, "token"
    through the API token named `token` (MCP, ai-chat). `original` says
    whether it is a state of the note as written or of its version in
    `language`; `size` is its text's length in characters.
    """

    id: int
    language: str
    original: bool
    created_at: str
    author: str | None
    yours: bool
    via: Literal["web", "token"]
    token: str | None
    title: str
    size: int

    @classmethod
    def from_domain(
        cls, revision: RevisionSummary, viewer: str
    ) -> "RevisionSummaryResponse":
        return cls(**_revision_fields(revision, viewer))


class RevisionResponse(RevisionSummaryResponse):
    """GET /api/notes/{key}/revisions/{id}: the row, and the state itself.
    folder, tags, status, visibility and is_shared are the note's, kept
    with a state of the note as written; null in a translation's."""

    description: str | None
    content: str
    folder: str | None
    tags: list[str] | None
    status: str | None
    visibility: VisibilityName | None
    is_shared: bool | None

    @classmethod
    def from_revision(cls, revision: Revision, viewer: str) -> "RevisionResponse":
        return cls(
            **_revision_fields(revision, viewer),
            description=revision.description,
            content=revision.content,
            folder=revision.folder,
            tags=None if revision.tags is None else list(revision.tags),
            status=revision.status,
            visibility=(
                None if revision.visibility is None else revision.visibility.value
            ),
            is_shared=revision.is_shared,
        )


def _revision_fields(revision: RevisionSummary, viewer: str) -> dict[str, Any]:
    return {
        "id": revision.id,
        "language": revision.language,
        "original": revision.original,
        "created_at": iso(revision.created_at),
        "author": revision.author,
        "yours": revision.author_id == viewer,
        "via": revision.via,
        "token": revision.token,
        "title": revision.title,
        "size": revision.size,
    }
