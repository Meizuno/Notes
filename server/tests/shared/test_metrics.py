"""What VictoriaMetrics is handed: durations by route, and the process.

The route label is the part with a rule behind it. It is the declared
template, never the path: a note's slug is somebody's title, and a label
outlives the request by the whole retention.
"""

import multiprocessing
import socket
import uuid
from typing import Any, cast

import httpx
import pytest
from prometheus_client.parser import text_string_to_metric_families
from starlette.routing import Route

from notes.shared.api.metrics import Metrics, route_of
from tests.conftest import sign_in

pytestmark = pytest.mark.usefixtures("pool")

DURATIONS = "http_request_duration_seconds_count"


def metrics_of(client: httpx.AsyncClient) -> Metrics:
    metrics: Metrics = cast(Any, client._transport).app.state.metrics
    return metrics


def count(metrics: Metrics, **labels: str) -> float:
    return metrics.registry.get_sample_value(DURATIONS, labels) or 0.0


async def test_a_request_is_counted_under_its_route_template(client):
    slug = f"my-secret-plans-{uuid.uuid4().hex[:8]}"

    await client.get(f"/api/notes/{slug}")

    metrics = metrics_of(client)
    assert count(metrics, method="GET", route="/api/notes/{key}", status="4xx") == 1
    # And the slug — somebody's title — is nowhere in what would be scraped.
    assert all(
        slug not in str(sample.labels)
        for family in metrics.registry.collect()
        for sample in family.samples
    )


async def test_a_signed_in_read_is_counted_as_a_success(client):
    await sign_in(client, "dev@example.com")
    await client.get("/api/notes/tree")

    metrics = metrics_of(client)
    assert count(metrics, method="GET", route="/api/notes/tree", status="2xx") == 1


async def test_health_is_not_measured(client):
    await client.get("/health")
    await client.get("/api/health")

    metrics = metrics_of(client)
    assert count(metrics, method="GET", route="/health", status="2xx") == 0
    assert count(metrics, method="GET", route="/api/health", status="2xx") == 0


async def test_a_path_no_route_matched_is_one_series_not_one_per_path(client):
    await client.get("/api/nothing-here")
    await client.get("/api/nor-here")

    metrics = metrics_of(client)
    assert count(metrics, method="GET", route="unmatched", status="4xx") == 2


class TestRouteOf:
    """The label without a server: what a matched route turns into."""

    @staticmethod
    def label(path: str, template: str) -> str:
        return route_of({"path": path, "route": Route(template, endpoint=_nothing)})

    def test_a_route_included_under_a_prefix_gets_the_prefix_back(self):
        # FastAPI hands over the route as its router declared it, so without
        # this /api/notes/tree and a /tree elsewhere would be one series.
        assert self.label("/api/notes/tree", "/tree") == "/api/notes/tree"
        assert self.label("/api/auth/me", "/me") == "/api/auth/me"

    def test_and_its_parameters_stay_parameters(self):
        assert self.label("/api/notes/my-plans", "/{key}") == "/api/notes/{key}"

    def test_a_route_that_matched_the_whole_path_is_left_alone(self):
        # Every page of the client: one series, however many notes.
        assert self.label("/my-plans", "/{path:path}") == "/{path:path}"


async def _nothing(request):
    return None


def _free_port() -> int:
    # Probed on every interface, the way the exporter binds it. A port that
    # is free on 127.0.0.1 can still be held on another address, and then
    # the exporter's bind is refused — the likeliest reading of a CI run in
    # which neither worker got the port and nothing answered on it.
    with socket.socket() as probe:
        probe.bind(("", 0))
        return int(probe.getsockname()[1])


def test_the_exporter_serves_on_its_own_port_and_stops():
    port = _free_port()
    metrics = Metrics()

    stop = metrics.serve(port)
    assert stop is not None
    try:
        page = httpx.get(f"http://127.0.0.1:{port}/metrics", timeout=5).text
    finally:
        stop()

    assert "process_cpu_seconds_total" in page
    assert "process_resident_memory_bytes" in page
    assert "http_request_duration_seconds" in page


def test_two_workers_share_one_port_and_are_counted_together(
    tmp_path, monkeypatch
):
    """What production runs: uvicorn with two workers, each a process of its
    own with its own Metrics. Both used to bind the port; the second one
    failed, and uvicorn stopped the whole server over it.
    """
    # Read by prometheus_client as it is imported, so it has to be in the
    # workers' environment from the start — which spawn copies from here.
    monkeypatch.setenv("PROMETHEUS_MULTIPROC_DIR", str(tmp_path))
    port = _free_port()
    spawn = multiprocessing.get_context("spawn")
    answers = spawn.Queue()
    scraped = spawn.Event()
    workers = []
    served = []
    try:
        # One after the other, so that which of them gets the port is decided
        # here rather than by the scheduler: the first must get it and the
        # second must find it taken. Real workers starting together were
        # checked against the image, with uvicorn and two of them.
        for _ in range(2):
            worker = spawn.Process(target=_worker, args=(port, answers, scraped))
            worker.start()
            workers.append(worker)
            served.append(answers.get(timeout=60))
        # Before the scrape, so a failure says which worker did what rather
        # than only that nothing answered on the port.
        assert served == [True, False]
        page = httpx.get(f"http://127.0.0.1:{port}/metrics", timeout=5).text
    finally:
        scraped.set()
        for worker in workers:
            worker.join(timeout=30)

    assert all(worker.exitcode == 0 for worker in workers)
    labels = {"method": "GET", "route": "unmatched", "status": "2xx"}
    assert _sample(page, DURATIONS, labels) == 2
    # The server as a whole: CPU is spent by the workers, not by one of them.
    assert (_sample(page, "process_cpu_seconds_total", {}) or 0) > 0


def _worker(port, answers, scraped):
    """One uvicorn worker, as far as metrics go: a request, then the port."""
    metrics = Metrics()
    metrics.observe({"method": "GET", "path": "/anything"}, 200, 0.01)
    stop = metrics.serve(port)
    answers.put(stop is not None)
    scraped.wait(timeout=120)
    if stop is not None:
        stop()


def _sample(page: str, name: str, labels: dict[str, str]) -> float | None:
    for family in text_string_to_metric_families(page):
        for sample in family.samples:
            if sample.name == name and sample.labels == labels:
                return sample.value
    return None
