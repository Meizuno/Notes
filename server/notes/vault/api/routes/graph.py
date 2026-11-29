from fastapi import APIRouter, Depends
from fastapi.responses import Response

from notes.auth.api.security import get_viewer
from notes.vault.api.dependencies import get_language, get_read_graph_use_case
from notes.vault.api.schemas import graph_json
from notes.vault.use_cases.read_graph import ReadGraphCommand, ReadGraphUseCase

router = APIRouter(tags=["notes"])


@router.get("/graph")
async def read_graph(
    viewer: str | None = Depends(get_viewer),
    language: str | None = Depends(get_language),
    read_graph: ReadGraphUseCase = Depends(get_read_graph_use_case),
) -> Response:
    """The home page's graph: `{nodes: [{id, slug?, title, type, folder,
    links}], edges: [{source, target}]}`. See vault/graph.py."""
    graph = await read_graph.execute(ReadGraphCommand(viewer, language))
    return Response(graph_json(graph), media_type="application/json")
