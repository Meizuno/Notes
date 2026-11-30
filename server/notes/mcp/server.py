"""The MCP server: the official SDK's low-level Server, five tools.

Low-level rather than the decorator API, because the tool list has to read
exactly as the Node server published it — input schemas included — and the
decorator API would derive its own from Python signatures.

The endpoint runs it statelessly over Streamable HTTP, a fresh transport per
request as the Nuxt handler did (`sessionIdGenerator: undefined`). Who is
calling is resolved by the HTTP gate before the request reaches the SDK and
left on the request's state, which the SDK hands each handler as
`ctx.request`.

Each call is timed, from the call to its result, and handed to `observe`
with the tool and how it ended — the Apps dashboard's "MCP tools" row.
"""

import time
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from typing import Any, Final

import mcp_types as types
import orjson
from mcp.server.context import ServerRequestContext
from mcp.server.lowlevel.server import Server

from notes.mcp.guide import INSTRUCTIONS
from notes.mcp.tools import TOOL_SPECS, ToolCallRefused, VaultTools, call_tool
from notes.shared.adapters import get_logger
from notes.shared.exceptions import NotesError

SERVER_NAME: Final = "notes"
SERVER_VERSION: Final = "1.0.0"

# Where the endpoint leaves the caller's user id on the request's state, and
# the name of the API token it came with (None for a session).
USER_KEY: Final = "notes_mcp_user"
TOKEN_KEY: Final = "notes_mcp_token"  # noqa: S105 - a state key, not a secret

OpenVault = Callable[[], AbstractAsyncContextManager[VaultTools]]

# (tool, outcome, seconds). Outcome: "ok"; "refused", an error result the
# caller can act on (an unknown tool, arguments that do not fit, a rule the
# use case enforces); "failed", the tool crashed and the caller got
# "Internal error".
ObserveTool = Callable[[str, str, float], None]

# What a call is labelled with. The name is the client's to choose, and a
# label is kept for the whole retention: a name that is none of these is one
# "unknown" series, never one per name somebody tried.
TOOL_NAMES: Final = frozenset(spec.name for spec in TOOL_SPECS)


def _text(value: str, *, error: bool = False) -> types.CallToolResult:
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=value)],
        is_error=error,
    )


def _user_of(ctx: ServerRequestContext[Any, Any]) -> str | None:
    request = ctx.request
    if request is None:
        return None
    user = getattr(request.state, USER_KEY, None)
    return user if isinstance(user, str) else None


def _token_of(ctx: ServerRequestContext[Any, Any]) -> str | None:
    request = ctx.request
    token = None if request is None else getattr(request.state, TOKEN_KEY, None)
    return token if isinstance(token, str) else None


def build_server(open_vault: OpenVault, observe: ObserveTool) -> Server[Any]:
    """The server, with the tools reaching the vault through `open_vault` —
    a connection and the use cases over it, for the length of one call —
    and every call's time handed to `observe`."""
    logger = get_logger()

    async def list_tools(
        _ctx: ServerRequestContext[Any, Any],
        _params: types.PaginatedRequestParams | None,
    ) -> types.ListToolsResult:
        return types.ListToolsResult(
            tools=[
                types.Tool(
                    name=spec.name,
                    description=spec.description,
                    input_schema=spec.input_schema,
                )
                for spec in TOOL_SPECS
            ]
        )

    async def answer(
        user_id: str, token: str | None, params: types.CallToolRequestParams
    ) -> tuple[types.CallToolResult, str]:
        try:
            async with open_vault() as vault:
                payload = await call_tool(
                    params.name, params.arguments, user_id, vault, token=token
                )
        except ToolCallRefused as refused:
            return _text(str(refused), error=True), "refused"
        except NotesError as failed:
            # A rule the use case enforces (a title too long, the pool full):
            # an error result, as a thrown error became one in the Node SDK.
            return _text(failed.message, error=True), "refused"
        except Exception as crashed:
            logger.exception("mcp_tool_failed", tool=params.name, error=str(crashed))
            return _text("Internal error", error=True), "failed"
        # Text as it is (the writing guide, markdown a model reads); anything
        # else as JSON.stringify spelled it: compact, non-ASCII as it is.
        text = payload if isinstance(payload, str) else orjson.dumps(payload).decode()
        return _text(text), "ok"

    async def run_tool(
        ctx: ServerRequestContext[Any, Any], params: types.CallToolRequestParams
    ) -> types.CallToolResult:
        user_id = _user_of(ctx)
        if user_id is None:  # pragma: no cover - the endpoint always sets it
            return _text("Unauthorized", error=True)
        started = time.perf_counter()
        result, outcome = await answer(user_id, _token_of(ctx), params)
        tool = params.name if params.name in TOOL_NAMES else "unknown"
        observe(tool, outcome, time.perf_counter() - started)
        return result

    return Server(
        SERVER_NAME,
        version=SERVER_VERSION,
        # For a client that gives its model the server's instructions; the
        # same pointer is in the tools themselves for one that does not.
        instructions=INSTRUCTIONS,
        on_list_tools=list_tools,
        on_call_tool=run_tool,
    )
