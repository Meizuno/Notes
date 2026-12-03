from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import cast

import asyncpg
from fastapi import APIRouter, Depends, Request
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.responses import Response
from starlette.types import Receive, Scope, Send

from notes.auth.api.dependencies import (
    get_access_tokens,
    get_account_repo,
    get_allow_list,
    get_refresh_token_repo,
    get_rotate_session_use_case,
    get_session_issuer,
)
from notes.auth.api.security import get_principal, presents_credentials
from notes.auth.exceptions import Unauthorized
from notes.auth.models import AllowList, Principal
from notes.auth.ports import AccessTokens
from notes.mcp.server import TOKEN_KEY, USER_KEY, OpenVault, build_server
from notes.mcp.tools import VaultTools
from notes.shared.api.dependencies import (
    get_api_token_resolver,
    get_app_logger,
    get_clock,
    get_pool,
    get_random_tokens,
    get_settings,
)
from notes.shared.api.metrics import Metrics
from notes.shared.api.middleware import MAX_BODY
from notes.shared.api.ratelimit import TooManyRequests, client_ip
from notes.shared.config import Settings
from notes.shared.database import borrowed
from notes.shared.ports import Clock, Logger, RandomTokens, RateLimiter
from notes.vault.repositories import SqlNoteRepository
from notes.vault.use_cases.create_note import CreateNoteUseCase
from notes.vault.use_cases.delete_note import DeleteNoteUseCase
from notes.vault.use_cases.edit_note import EditNoteUseCase
from notes.vault.use_cases.list_backlinks import ListBacklinksUseCase
from notes.vault.use_cases.list_notes import ListNotesUseCase
from notes.vault.use_cases.list_revisions import ListRevisionsUseCase
from notes.vault.use_cases.read_note import ReadNoteUseCase
from notes.vault.use_cases.read_revision import ReadRevisionUseCase
from notes.vault.use_cases.restore_revision import RestoreRevisionUseCase
from notes.vault.use_cases.tags import ListTagsUseCase
from notes.vault.use_cases.translate_note import (
    DeleteTranslationUseCase,
    SaveTranslationUseCase,
)
from notes.vault.use_cases.update_note import UpdateNoteUseCase

router = APIRouter(tags=["mcp"])


def vault_opener(pool: asyncpg.Pool) -> OpenVault:
    """The composition for a tool call: a pooled connection, the repository
    over it, and the use cases over that — given back when the call ends."""

    @asynccontextmanager
    async def open_vault() -> AsyncIterator[VaultTools]:
        async with borrowed(pool) as connection:
            notes = SqlNoteRepository(connection)
            yield VaultTools(
                list_notes=ListNotesUseCase(notes),
                read_note=ReadNoteUseCase(notes),
                create_note=CreateNoteUseCase(notes),
                update_note=UpdateNoteUseCase(notes),
                delete_note=DeleteNoteUseCase(notes),
                save_translation=SaveTranslationUseCase(notes),
                delete_translation=DeleteTranslationUseCase(notes),
                list_tags=ListTagsUseCase(notes),
                list_backlinks=ListBacklinksUseCase(notes),
                edit_note=EditNoteUseCase(notes),
                list_revisions=ListRevisionsUseCase(notes),
                read_revision=ReadRevisionUseCase(notes),
                restore_revision=RestoreRevisionUseCase(notes),
            )

    return open_vault


def session_manager(
    pool: asyncpg.Pool, metrics: Metrics, *, anonymous_slots: int = 2
) -> StreamableHTTPSessionManager:
    """One per app, run for the app's lifetime (see main.lifespan).

    Stateless — a fresh transport per request, no session ids — and answering
    with an event stream, as the Node transport did by default. The body limit
    matches the rest of the API's: a note created through MCP can carry its
    images inline too. Every tool call is timed into `metrics`; anonymous
    calls run `anonymous_slots` at a time.
    """
    return StreamableHTTPSessionManager(
        app=build_server(
            vault_opener(pool), metrics.observe_tool, anonymous_slots=anonymous_slots
        ),
        stateless=True,
        json_response=False,
        max_request_body_size=MAX_BODY,
    )


class _HandedToMcp(Response):
    """A response that is the MCP transport answering the request itself.

    The route has done its part — the gate has resolved who is calling — and
    the body, still unread, belongs to the SDK. Starlette calls this with the
    request's own receive and send.
    """

    def __init__(
        self, manager: StreamableHTTPSessionManager, principal: Principal | None
    ) -> None:
        super().__init__()
        self._manager = manager
        self._principal = principal

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        state = scope.setdefault("state", {})
        state[USER_KEY] = None if self._principal is None else self._principal.user_id
        state[TOKEN_KEY] = None if self._principal is None else self._principal.token
        await self._manager.handle_request(scope, receive, send)


async def get_mcp_caller(
    request: Request,
    access_tokens: AccessTokens = Depends(get_access_tokens),
    random: RandomTokens = Depends(get_random_tokens),
    clock: Clock = Depends(get_clock),
    logger: Logger = Depends(get_app_logger),
    allowed: AllowList = Depends(get_allow_list),
    settings: Settings = Depends(get_settings),
) -> Principal | None:
    """Who is calling — `get_principal` — on a connection of its own, given
    back before the call is answered. None for a caller who presents nothing
    (anonymous); a token that is not valid, or an ended session, is 401.

    Not the usual `Depends(get_connection)` providers: a dependency with
    `yield` gives its connection back only once the response has been SENT,
    and an MCP call is answered while the response is being sent
    (`_HandedToMcp`). Through them, every call held that connection for its
    whole length and took a second one for its tool — two per call, so ten
    calls at once took the pool's ten and waited on each other until the
    pool's timeout turned them into 503s, anonymous calls queuing for their
    turn included. So the same providers, called here on a borrowed
    connection: one connection per call, and none while one waits.
    """
    if not presents_credentials(request):
        return None
    async with borrowed(get_pool(request)) as connection:
        accounts = await get_account_repo(connection)
        refresh_tokens = await get_refresh_token_repo(connection)
        sessions = await get_session_issuer(
            refresh_tokens, access_tokens, random, clock, settings
        )
        rotate = await get_rotate_session_use_case(
            accounts, refresh_tokens, sessions, clock, logger, allowed
        )
        api_tokens = await get_api_token_resolver(connection)
        return await get_principal(request, access_tokens, rotate, api_tokens, allowed)


def admit_anonymous(request: Request, settings: Settings) -> None:
    """Lets a caller without a token in, or says why not: MCP closed to them
    (401, as before there was anonymous), or this address's allowance spent
    (429, with when to come back) — before the SDK reads a byte."""
    if not settings.mcp_is_open:
        raise Unauthorized()
    limiter = cast(RateLimiter, request.app.state.mcp_limiter)
    allowed, retry_after = limiter.allow(
        client_ip(request, trust_proxy=settings.proxy_is_trusted)
    )
    if not allowed:
        raise TooManyRequests(
            "too many requests without a token — wait a moment, or use an API token",
            retry_after,
        )


@router.api_route("/mcp", methods=["GET", "POST", "DELETE"], include_in_schema=False)
async def mcp(
    request: Request,
    principal: Principal | None = Depends(get_mcp_caller),
    settings: Settings = Depends(get_settings),
) -> Response:
    """MCP over Streamable HTTP, for ai-chat and any other MCP client.

    `Authorization: Bearer <api token>` (or a session) — every tool runs as
    that user, never as a caller-asserted id, and every change it makes is
    attributed in the note's history to that token, by name. A token that
    is not valid is 401, before the SDK sees anything.

    Without any: anonymous, the PUBLIC notes and the reading tools only,
    counted per address (NOTES_MCP_ANONYMOUS_RATE_LIMIT; 0 closes it).
    """
    if principal is None:
        admit_anonymous(request, settings)
    manager = cast(StreamableHTTPSessionManager, request.app.state.mcp)
    return _HandedToMcp(manager, principal)
