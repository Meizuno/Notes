from fastapi import APIRouter, Depends

from notes.auth.api.security import get_viewer
from notes.vault.api.dependencies import get_list_tags_use_case
from notes.vault.use_cases.tags import ListTagsCommand, ListTagsUseCase

router = APIRouter(tags=["notes"])


@router.get("/tags")
async def list_tags(
    viewer: str | None = Depends(get_viewer),
    list_tags: ListTagsUseCase = Depends(get_list_tags_use_case),
) -> list[dict[str, object]]:
    """Every tag on a note the caller may see: `[{tag, notes}]`, most used
    first. A tag's notes are a search away: `GET /api/notes?search=%23tag`."""
    counts = await list_tags.execute(ListTagsCommand(viewer))
    return [{"tag": tag, "notes": notes} for tag, notes in counts]
