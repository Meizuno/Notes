"""What VictoriaMetrics scrapes: how long each route takes, each MCP tool
call, and the process.

Forma's, as it is: the same names and labels, so the Apps dashboard in
Grafana reads notes the way it reads Forma and English.

Served on a port of its own (NOTES_METRICS_PORT), never on the app's. Traefik
sends everything on the public host to the app's port, so /metrics there
would be public too; a port no router points at is reachable only from inside
the deployment's networks, which is where the scraper is.

The image runs one uvicorn worker. Should it ever run more, set
PROMETHEUS_MULTIPROC_DIR: every worker then writes its observations to files
of its own there, only one of them gets the port, and that one adds up all
the files when it is scraped. CPU and memory are counted for the whole server
either way, not for whichever worker happened to answer.

One registry per app rather than prometheus_client's global one. create_app is
called once per test, and the same metric registered twice in one registry is
an error — and a global registry would be the module-level state this server
does not keep.
"""

import errno
import multiprocessing
import os
from collections.abc import Callable, Iterable, Iterator

from prometheus_client import (
    CollectorRegistry,
    Histogram,
    PlatformCollector,
    start_http_server,
)
from prometheus_client.core import CounterMetricFamily, GaugeMetricFamily, Metric
from prometheus_client.multiprocess import MultiProcessCollector
from prometheus_client.registry import Collector
from starlette.types import Scope

# Seconds. The library's own buckets stop at ten; a stream (the NDJSON list,
# an MCP call) is timed to its last byte and can run past that.
_BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60)

# Polled by Traefik and docker, and as uninteresting here as in the log.
_UNMEASURED = frozenset({"/health", "/api/health"})


def route_of(scope: Scope) -> str:
    """The route a request matched, as declared: `/api/notes/{key}`.

    Never the path itself: a label is kept for the retention of every series
    it is in, and a note's slug is somebody's title. The template keeps the
    number of series bounded by the number of routes rather than by the
    number of notes — every page of the client is `/{path:path}`.
    """
    route = scope.get("route")
    if route is None:
        # A Mount sets an endpoint and no route; the only one here is /assets.
        return "static" if "endpoint" in scope else "unmatched"
    path: str = scope["path"]
    root: str = scope.get("root_path", "")
    if root and path.startswith(root):
        path = path[len(root) :]
    # FastAPI keeps an included router whole rather than copying its routes
    # with the prefix written into them, so the route a request matched may
    # know only its tail: "/{key}" for /api/notes/{key}. Whatever of the path
    # sits in front of the part the route matches is the prefix it was
    # included under. Those prefixes are literal here (/api, /api/notes); the
    # parameters are all inside the routes' own templates.
    for cut, char in enumerate(path):
        if char == "/" and route.path_regex.match(path[cut:]):
            return path[:cut] + str(route.path)
    return str(route.path)


def _processes() -> Iterator[tuple[int, int, list[str]]]:
    """Every process this container can see: pid, parent pid, /proc stat."""
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/stat") as stat:
                raw = stat.read()
        except OSError:
            continue  # gone between the listing and the read
        # The command name sits in parentheses and may contain spaces; what
        # follows the last ")" is the state and then numbers, ppid first.
        fields = raw[raw.rfind(")") + 2 :].split()
        yield int(entry), int(fields[1]), fields


class _ServerProcesses(Collector):
    """CPU seconds and resident memory of the whole server.

    The root is uvicorn's supervisor when this is one of its workers, and
    this process otherwise. Counted: the root and every child of it. CPU stays
    monotonic as workers come and go, because a child that exits is reaped by
    the root and its time moves into the root's cutime and cstime, which are
    counted too. A healthcheck's `python -c` is started by docker rather than
    by the supervisor, so it is in none of this.
    """

    def __init__(self) -> None:
        parent = multiprocessing.parent_process()
        self._root = parent.pid if parent is not None else os.getpid()
        self._tick = os.sysconf("SC_CLK_TCK")
        self._page = os.sysconf("SC_PAGE_SIZE")

    def collect(self) -> Iterable[Metric]:
        ticks = 0
        pages = 0
        for pid, ppid, fields in _processes():
            if self._root in (pid, ppid):
                # utime, stime, cutime, cstime; then rss, in pages.
                ticks += sum(int(field) for field in fields[11:15])
                pages += int(fields[21])
        yield CounterMetricFamily(
            "process_cpu_seconds_total",
            "CPU time of the server: the uvicorn supervisor and its workers.",
            value=ticks / self._tick,
        )
        yield GaugeMetricFamily(
            "process_resident_memory_bytes",
            "Resident memory of the server: the uvicorn supervisor and its workers.",
            value=pages * self._page,
        )


class Metrics:
    """The registry, and the two histograms the server writes to itself.

    CPU seconds and resident memory per container come from here, and
    nothing else in the stack measures them — node-exporter only sees the
    host as a whole.
    """

    def __init__(self) -> None:
        self.registry = CollectorRegistry()
        self.registry.register(_ServerProcesses())
        PlatformCollector(registry=self.registry)
        self._shared = os.environ.get("PROMETHEUS_MULTIPROC_DIR", "")
        if self._shared:
            os.makedirs(self._shared, exist_ok=True)
            # The library leaves this one constructor unannotated.
            MultiProcessCollector(self.registry, path=self._shared)  # type: ignore[no-untyped-call]
        self._requests = Histogram(
            "http_request_duration_seconds",
            "Time to serve a request, to its last byte, by route template.",
            ("method", "route", "status"),
            buckets=_BUCKETS,
            # Shared, the collector above reads this worker's numbers back
            # from its files along with everybody else's, and registering the
            # histogram as well would print them twice.
            registry=None if self._shared else self.registry,
        )
        # /api/mcp is one route whatever is called through it; this is the
        # time of each call inside it, by the tool it ran — and whether the
        # caller had a token, so what anonymous callers cost is its own series.
        self._tools = Histogram(
            "mcp_tool_duration_seconds",
            "Time an MCP tool call takes, from the call to its result, by tool.",
            ("tool", "outcome", "caller"),
            buckets=_BUCKETS,
            registry=None if self._shared else self.registry,
        )

    def observe_tool(
        self, tool: str, outcome: str, caller: str, seconds: float
    ) -> None:
        """One tool call: see mcp/server.py for the labels."""
        self._tools.labels(tool, outcome, caller).observe(seconds)

    def observe(self, scope: Scope, status: int, seconds: float) -> None:
        route = route_of(scope)
        if route in _UNMEASURED:
            return
        # 0 is a request that never started an answer: an exception on its
        # way to the 500 handler, or a client that left first.
        status_class = f"{status // 100}xx" if status else "none"
        self._requests.labels(scope["method"], route, status_class).observe(seconds)

    def serve(self, port: int) -> Callable[[], None] | None:
        """Start the exporter on its own thread; returns what stops it.

        None when another worker got the port first. The workers start
        together and only one can bind it, and with the shared directory it
        does not matter which: any of them reports all of them. If that one
        dies, uvicorn starts a replacement, which finds the port free again.
        Without the directory a taken port is a real conflict, and raises.
        """
        try:
            server, thread = start_http_server(port, registry=self.registry)
        except OSError as refused:
            if refused.errno != errno.EADDRINUSE or not self._shared:
                raise
            return None

        def stop() -> None:
            server.shutdown()
            server.server_close()
            thread.join()

        return stop
