"""The limit callers without a token are counted against: the bucket, and
who a request is counted as."""

from typing import Any

from starlette.requests import Request

from notes.shared.adapters import TokenBucketLimiter
from notes.shared.api.ratelimit import TooManyRequests, client_ip


class Ticking:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class TestTheBucket:
    def test_a_burst_then_a_wait(self):
        clock = Ticking()
        limiter = TokenBucketLimiter(3, 60, clock=clock)
        assert [limiter.allow("a")[0] for _ in range(3)] == [True, True, True]
        allowed, retry_after = limiter.allow("a")
        assert allowed is False
        # One of three back every twenty seconds.
        assert 19 < retry_after <= 20

    def test_refills_as_time_passes(self):
        clock = Ticking()
        limiter = TokenBucketLimiter(3, 60, clock=clock)
        for _ in range(3):
            limiter.allow("a")
        clock.now += 20
        assert limiter.allow("a")[0] is True
        assert limiter.allow("a")[0] is False

    def test_each_key_its_own(self):
        limiter = TokenBucketLimiter(1, 60, clock=Ticking())
        assert limiter.allow("a")[0] is True
        assert limiter.allow("b")[0] is True
        assert limiter.allow("a")[0] is False

    def test_never_says_wait_for_no_time(self):
        limiter = TokenBucketLimiter(1000, 1, clock=Ticking())
        for _ in range(1000):
            limiter.allow("a")
        assert limiter.allow("a") == (False, 1.0)

    def test_forgets_idle_callers(self):
        clock = Ticking()
        limiter = TokenBucketLimiter(1, 60, clock=clock)
        limiter.allow("a")
        clock.now += 121
        limiter.allow("b")
        assert set(limiter._buckets) == {"b"}


def _request(headers: dict[str, str], peer: str = "10.0.0.9") -> Request:
    scope: dict[str, Any] = {
        "type": "http",
        "method": "POST",
        "path": "/api/mcp",
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
        "client": (peer, 1234),
    }
    return Request(scope)


class TestWhoACallerIs:
    def test_the_peer_when_the_proxy_is_not_trusted(self):
        request = _request(
            {"CF-Connecting-IP": "203.0.113.1", "X-Forwarded-For": "203.0.113.2"}
        )
        assert client_ip(request, trust_proxy=False) == "10.0.0.9"

    def test_cloudflare_first(self):
        request = _request(
            {
                "CF-Connecting-IP": "203.0.113.1",
                "X-Forwarded-For": "198.51.100.7, 172.20.0.4",
                "X-Real-Ip": "172.20.0.4",
            }
        )
        assert client_ip(request, trust_proxy=True) == "203.0.113.1"

    def test_the_last_forwarded_entry_without_cloudflare(self):
        # The first entry is the client's own to write.
        request = _request({"X-Forwarded-For": "1.2.3.4, 203.0.113.5"})
        assert client_ip(request, trust_proxy=True) == "203.0.113.5"

    def test_the_real_ip_then_the_peer(self):
        assert client_ip(_request({"X-Real-Ip": "203.0.113.6"}), trust_proxy=True) == (
            "203.0.113.6"
        )
        assert client_ip(_request({}), trust_proxy=True) == "10.0.0.9"


def test_the_refusal_says_when_to_come_back():
    refused = TooManyRequests("slow down", 2.2)
    assert refused.status == 429
    assert refused.headers == {"Retry-After": "3"}
    assert TooManyRequests("slow down", 0).headers == {"Retry-After": "1"}
