from fastapi import APIRouter

from notes.files.api.routes import files

router = APIRouter()
router.include_router(files.router)
