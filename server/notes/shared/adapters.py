import hashlib
import secrets
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import structlog


class SystemClock:
    def now(self) -> datetime:
        return datetime.now(UTC)


class SecretsRandomTokens:
    def token(self) -> str:
        return secrets.token_urlsafe(32)


class TokenBucketLimiter:
    """A token bucket per key, refilled continuously rather than in steps —
    Forma's, as it is there.

    Continuous refill means a caller who pauses for a third of the window gets
    a third of their allowance back, instead of everybody being let through
    at once on a window boundary.

    In memory, because the server is one process (the Dockerfile runs one
    uvicorn, no workers): a shared store would add an operational dependency
    to protect one process. Run as several, the limits multiply by their
    number.
    """

    def __init__(
        self,
        burst: int,
        window_seconds: float,
        *,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._capacity = float(max(burst, 1))
        window = window_seconds if window_seconds > 0 else 60.0
        self._refill = self._capacity / window
        # An idle bucket is kept for two windows: long enough that a caller
        # cannot reset their allowance by pausing, short enough that the map
        # does not grow without bound.
        self._ttl = 2 * window
        self._now = clock
        self._buckets: dict[str, tuple[float, float]] = {}
        self._last_sweep = 0.0

    def allow(self, key: str) -> tuple[bool, float]:
        now = self._now()
        self._sweep(now)
        tokens, seen = self._buckets.get(key, (self._capacity, now))
        elapsed = now - seen
        if elapsed > 0:
            tokens = min(self._capacity, tokens + elapsed * self._refill)
        if tokens >= 1:
            self._buckets[key] = (tokens - 1, now)
            return True, 0.0
        self._buckets[key] = (tokens, now)
        return False, max(1.0, (1 - tokens) / self._refill)

    def _sweep(self, now: float) -> None:
        """Drops the buckets nobody has touched for a while: from allow(), at
        most once per ttl, so the limiter needs no task and no shutdown. A
        full bucket is the same as none, so dropping it forgets nothing."""
        if now - self._last_sweep < self._ttl:
            return
        self._last_sweep = now
        self._buckets = {
            key: bucket
            for key, bucket in self._buckets.items()
            if now - bucket[1] <= self._ttl
        }


def hash_token(raw: str) -> str:
    """The digest a refresh token or an API token is stored as.

    sha256 rather than bcrypt: these are 32 bytes of entropy this server
    generated, so there is nothing to brute-force and no reason to pay a work
    factor on every request that presents one.
    """
    return hashlib.sha256(raw.encode()).hexdigest()


def get_logger(**initial: Any) -> Any:
    return structlog.get_logger(**initial)
