"""Who a limit is counted against, and the refusal when it is spent.

Forma's rules, as they are there (forma/shared/api/ratelimit.py): the same
stack stands in front of both — Cloudflare, the tunnel, Traefik — so the same
header names the person.
"""

import math

from starlette.requests import Request

from notes.shared.exceptions import ApplicationError


class TooManyRequests(ApplicationError):
    code = "too_many_requests"
    status = 429
    status_message = "Too Many Requests"

    def __init__(self, message: str, retry_after: float) -> None:
        super().__init__(message)
        # So a well-behaved client knows when to come back rather than
        # hammering. Never zero: see TokenBucketLimiter.allow.
        self.headers = {"Retry-After": str(max(1, math.ceil(retry_after)))}


def client_ip(request: Request, *, trust_proxy: bool) -> str:
    """The address a limit is counted against.

    Behind a proxy the peer is the proxy, so without this every caller would
    share one allowance. The forwarded headers carry the real address, but
    only a proxy we run may be believed, since anyone can send them.

    **Cloudflare first, where it is there.** This app is reached as client →
    Cloudflare → cloudflared → Traefik → here. Traefik appends the peer it
    saw — the tunnel — so the last X-Forwarded-For entry and X-Real-Ip both
    name cloudflared, and everybody would count as one. CF-Connecting-IP is
    set by Cloudflare at the edge, overwritten there if a client sends one,
    and is the one header that names the person. Without Cloudflare it is
    absent and the rule below applies, right for a Traefik that is the edge.

    The fallback reads X-Forwarded-For from the RIGHT: its first entry is the
    client's to write, and taking it would hand an attacker a fresh allowance
    per request.
    """
    if trust_proxy:
        edge = request.headers.get("cf-connecting-ip", "").strip()
        if edge:
            return edge
        forwarded = request.headers.get("x-forwarded-for", "")
        last = forwarded.split(",")[-1].strip()
        if last:
            return last
        real = request.headers.get("x-real-ip", "").strip()
        if real:
            return real
    return request.client.host if request.client else "unknown"
