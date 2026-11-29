"""The tree and the graph, written by orjson, are what the pydantic models
they replaced wrote: the same keys, in the same order, with the same values.

The models below are those models, kept here as the reference.
"""

import json
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from pydantic import BaseModel, Field, TypeAdapter

from notes.shared.text import iso
from notes.vault.api.schemas import graph_json, tree_json
from notes.vault.graph import build_graph
from notes.vault.models import NoteSummary


class TreeEntry(BaseModel):
    id: str
    slug: str
    title: str
    folder: str | None
    created_at: str


class FolderNode(BaseModel):
    id: str
    title: str
    type: Literal["folder"]
    folder: str | None
    links: int


class NoteNode(BaseModel):
    id: str
    slug: str
    title: str
    type: Literal["note"]
    folder: str | None
    links: int


class Edge(BaseModel):
    source: str
    target: str


class GraphModel(BaseModel):
    nodes: list[Annotated[NoteNode | FolderNode, Field(discriminator="type")]]
    edges: list[Edge]


START = datetime(2026, 1, 2, 3, 4, 5, 678901)
NOTES = [
    NoteSummary(
        id=f"00000000-0000-4000-8000-{i:012d}",
        slug=f"note-{i}",
        title=title,
        folder=folder,
        created_at=START + timedelta(minutes=i, microseconds=i * 37),
        updated_at=START,
    )
    for i, (title, folder) in enumerate(
        [
            ("Plain", "Programming/Languages"),
            ('Quotes "and" </script> & ünïcødé ✓', "Programming"),
            ("Root note", None),
            ("Deep", "A/B/C/D"),
            ("Empty segments", "a//b"),
            ("Line\nbreak\ttab", "Programming/Languages"),
        ]
    )
]


def keys_in_order(value: object) -> object:
    """The JSON with every object turned into its list of (key, value) pairs,
    so a comparison sees the order of the keys too."""
    if isinstance(value, dict):
        return [(k, keys_in_order(v)) for k, v in value.items()]
    if isinstance(value, list):
        return [keys_in_order(v) for v in value]
    return value


def test_the_tree_is_what_the_model_wrote():
    reference = TypeAdapter(list[TreeEntry]).dump_json(
        [
            TreeEntry(
                id=n.id,
                slug=n.slug,
                title=n.title,
                folder=n.folder,
                created_at=iso(n.created_at),
            )
            for n in NOTES
        ]
    )
    assert keys_in_order(json.loads(tree_json(NOTES))) == keys_in_order(
        json.loads(reference)
    )


def test_the_graph_is_what_the_model_wrote():
    graph = build_graph(NOTES)
    reference = GraphModel(
        nodes=[
            NoteNode(
                id=n.id,
                slug=n.slug or "",
                title=n.title,
                type="note",
                folder=n.folder,
                links=n.links,
            )
            if n.type == "note"
            else FolderNode(
                id=n.id, title=n.title, type="folder", folder=n.folder, links=n.links
            )
            for n in graph.nodes
        ],
        edges=[Edge(source=e.source, target=e.target) for e in graph.edges],
    ).model_dump_json()
    assert keys_in_order(json.loads(graph_json(graph))) == keys_in_order(
        json.loads(reference)
    )


def _strftime_iso(moment: datetime) -> str:
    """iso() as it was, before isoformat replaced strftime."""
    if moment.tzinfo is not None:
        moment = moment.astimezone(UTC)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def test_iso_writes_what_it_wrote_before():
    moments = [START + timedelta(microseconds=k * 999_983) for k in range(500)]
    moments += [
        datetime(2026, 3, 29, 1, 59, 59, 999_999, tzinfo=UTC),
        datetime(1999, 12, 31),
    ]
    moments += [m.replace(tzinfo=UTC) for m in moments[:50]]
    for moment in moments:
        assert iso(moment) == _strftime_iso(moment)
