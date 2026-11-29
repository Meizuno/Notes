"""The vault as a folder-tree graph — the home page's, and the prompt's.

- One pseudo-node per folder path. Folders are implicit (never stored), and
  every prefix counts as one: `Programming/Languages` yields `Programming`
  and `Programming/Languages`.
- Each note connects to its leaf folder; each folder to its parent. The
  result is a forest in which notes cluster round their folder ancestors.
- `links` is each node's degree, which the renderer sizes discs by.

A folder node's id is `folder:<path>`; a note's is its UUID. The client
treats every id as opaque. Folder nodes come first, so a renderer that paints
in order draws them under the notes.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal

from notes.vault.models import NoteSummary

NodeType = Literal["note", "folder"]


@dataclass
class GraphNode:
    id: str
    title: str
    type: NodeType
    folder: str | None
    links: int = 0
    # Note nodes only — what the /<slug> link is built from.
    slug: str | None = None


@dataclass(frozen=True)
class GraphEdge:
    source: str
    target: str


@dataclass
class Graph:
    nodes: list[GraphNode] = field(default_factory=list)
    edges: list[GraphEdge] = field(default_factory=list)


def folder_id(path: str) -> str:
    return f"folder:{path}"


def ancestor_paths(folder: str) -> list[str]:
    """ "Programming/Languages" → ["Programming", "Programming/Languages"].
    Empty segments are skipped, as `split('/').filter(Boolean)` skipped them."""
    out: list[str] = []
    acc = ""
    for part in (p for p in folder.split("/") if p):
        acc = f"{acc}/{part}" if acc else part
        out.append(acc)
    return out


def parent_of(path: str) -> str | None:
    index = path.rfind("/")
    return None if index == -1 else path[:index]


def leaf_name(path: str) -> str:
    index = path.rfind("/")
    return path if index == -1 else path[index + 1 :]


def build_graph(notes: Iterable[NoteSummary]) -> Graph:
    notes = list(notes)
    graph = Graph()

    # Every folder path referenced by any note, ancestors included, in the
    # order first seen — a dict is the ordered set JavaScript's Set was. Each
    # distinct folder is split once, however many notes share it.
    paths: dict[str, None] = {}
    seen_folders: set[str] = set()
    for note in notes:
        folder = note.folder
        if not folder or folder in seen_folders:
            continue
        seen_folders.add(folder)
        for path in ancestor_paths(folder):
            paths.setdefault(path, None)

    for path in paths:
        graph.nodes.append(
            GraphNode(
                id=folder_id(path),
                title=leaf_name(path),
                type="folder",
                folder=parent_of(path),
            )
        )
    for note in notes:
        graph.nodes.append(
            GraphNode(
                id=note.id,
                slug=note.slug,
                title=note.title,
                type="note",
                folder=note.folder,
            )
        )

    # Degrees are counted as the edges are made, rather than in a second pass.
    degree: dict[str, int] = {}
    for note in notes:
        if note.folder:
            target = folder_id(note.folder)
            graph.edges.append(GraphEdge(source=note.id, target=target))
            degree[note.id] = degree.get(note.id, 0) + 1
            degree[target] = degree.get(target, 0) + 1
    for path in paths:
        parent = parent_of(path)
        if parent is not None:
            source, target = folder_id(path), folder_id(parent)
            graph.edges.append(GraphEdge(source=source, target=target))
            degree[source] = degree.get(source, 0) + 1
            degree[target] = degree.get(target, 0) + 1

    for node in graph.nodes:
        node.links = degree.get(node.id, 0)
    return graph
