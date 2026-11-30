"""A chart in a note, read as the client reads it.

A fenced block whose info string is ``chart`` is drawn as a chart by the
client (``client/src/lib/chart-spec.ts`` reads it, ``lib/chart.ts`` draws it).
A crawler runs no script, so the pre-render (``shared/api/seo.py``) gives it
the same numbers as a table. Both read the block by the same rules — a block
is a chart in both places or in neither — so change the two together::

    type: bar
    title: Expenses by month
    Month, Food, Transport
    Jan, 120, 40
    Feb, 90, 55

Settings come first, one ``key: value`` to a line: ``type`` (required: line,
bar, area, pie or scatter), ``title``, ``unit`` and ``stacked`` (true or
false). The rest is CSV: the first row names the columns, the first column
labels the rows, and every other column is a series of numbers. A pie draws
its first series only; a scatter's first column is numbers too. Blank lines
are skipped anywhere.

The client says why a block is not a chart; a crawler needs only to know
that it is not one, and gets the block as code.
"""

import math
import re
from dataclasses import dataclass
from typing import Final

CHART_TYPES: Final = frozenset({"line", "bar", "area", "pie", "scatter"})

# The most series a chart draws (a pie: slices) — one per colour of the
# client's palette.
MAX_SERIES: Final = 6

# re.ASCII throughout: JavaScript's \w and \d are ASCII, Python's are not.
_SETTING: Final = re.compile(r"([A-Za-z][\w-]*)\s*:(.*)", re.ASCII)
_NUMBER: Final = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?", re.ASCII)
_LINE_END: Final = re.compile(r"\r?\n")


@dataclass(frozen=True, slots=True)
class Chart:
    """What a chart shows, as the note wrote it."""

    type: str
    title: str
    unit: str
    #: The first column's name: what the rows are. May be empty.
    label: str
    #: The value columns drawn — a pie's first only.
    columns: tuple[str, ...]
    #: Each row: its label, then its drawn values as written.
    rows: tuple[tuple[str, ...], ...]


def is_chart_info(info: str) -> bool:
    """Whether a fence's info string asks for a chart: its first word is
    ``chart``, in any case."""
    words = info.split(maxsplit=1)
    return bool(words) and words[0].lower() == "chart"


def _is_number(cell: str) -> bool:
    return _NUMBER.fullmatch(cell) is not None and math.isfinite(float(cell))


def csv_cells(line: str) -> list[str] | None:
    """One CSV line's cells, each trimmed. A cell in double quotes may hold
    commas and ``""`` for a quote; None when such a cell is not closed, or is
    followed by anything but the next comma."""
    cells: list[str] = []
    i, end = 0, len(line)
    while True:
        while i < end and line[i].isspace():
            i += 1
        if i < end and line[i] == '"':
            cell: list[str] = []
            i += 1
            while True:
                if i >= end:
                    return None
                if line[i] == '"':
                    if line[i + 1 : i + 2] == '"':
                        cell.append('"')
                        i += 2
                        continue
                    i += 1
                    break
                cell.append(line[i])
                i += 1
            while i < end and line[i].isspace():
                i += 1
            if i < end and line[i] != ",":
                return None
            cells.append("".join(cell))
        else:
            comma = line.find(",", i)
            stop = end if comma == -1 else comma
            cells.append(line[i:stop].strip())
            i = stop
        if i >= end:
            return cells
        i += 1  # the comma


def parse_chart(source: str) -> Chart | None:
    """A chart block's source as a chart, or None when it is not one."""
    lines = _LINE_END.split(source)
    kind = title = unit = ""

    at = 0
    while at < len(lines):
        line = lines[at].strip()
        if line:
            setting = _SETTING.fullmatch(line)
            if setting is None:
                break
            key, value = setting[1].lower(), setting[2].strip()
            if key == "type":
                kind = value.lower()
            elif key == "title":
                title = value
            elif key == "unit":
                unit = value
            elif key != "stacked" or value.lower() not in {"true", "false"}:
                # A setting the client does not know, or `stacked` as
                # anything but true or false. (Stacking changes the picture,
                # not the numbers, so the table has no use for it.)
                return None
        at += 1

    if kind not in CHART_TYPES:
        return None
    rows = [line.strip() for line in lines[at:] if line.strip()]
    if len(rows) < 2:
        return None
    header = csv_cells(rows[0])
    if header is None or len(header) < 2 or not all(header[1:]):
        return None

    table: list[list[str]] = []
    for row in rows[1:]:
        cells = csv_cells(row)
        if cells is None or len(cells) != len(header):
            return None
        if kind == "scatter" and not _is_number(cells[0]):
            return None
        if not all(_is_number(cell) for cell in cells[1:]):
            return None
        table.append(cells)

    if kind != "pie":
        if len(header) - 1 > MAX_SERIES:
            return None
        columns = header[1:]
    else:
        # A pie draws its first series, one slice per row.
        values = [float(cells[1]) for cells in table]
        if len(table) > MAX_SERIES or min(values) < 0 or max(values) <= 0:
            return None
        columns = header[1:2]
        table = [cells[:2] for cells in table]

    return Chart(
        type=kind,
        title=title,
        unit=unit,
        label=header[0],
        columns=tuple(columns),
        rows=tuple(tuple(cells) for cells in table),
    )
