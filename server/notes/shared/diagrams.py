"""A mermaid diagram in a note, read as the client reads it, for crawlers.

A fenced block whose info string's first word is ``mermaid`` is drawn as a
diagram by the client (``client/src/lib/mermaid-spec.ts`` reads it,
``lib/mermaid.ts`` draws it): a flowchart or a sequence diagram, in Mermaid's
syntax, by the app's own reader — not the mermaid library. A crawler runs no
script, so the pre-render (``shared/api/seo.py``) gives it what the client
shows under the picture as its text version: a flowchart's links ("Write →
Review: ready", then any node no link reaches) or a sequence's messages
("Alice → Bob: Hello"), as a list.

The reading is the client's, for what that list needs — nodes and their
text, links and their labels, messages — and it refuses what the client
refuses, so a block is a diagram in both places or in neither: change the
two together. What the client only draws (shapes, styles, activations,
notes, the frames of loops) is read past here. A block that is not a diagram
— a mistake, or one of Mermaid's other types — stays code.
"""

import re
from dataclasses import dataclass
from typing import Final, Literal

# The first words a drawn diagram starts with. The client keeps the same list
# (lib/mermaid-spec.ts MERMAID_KEYWORDS), and the writing guide names them; a
# test holds the three in step.
MERMAID_KEYWORDS: Final = ("flowchart", "graph", "sequenceDiagram")

# The most a diagram may hold, as the client has it.
MAX_NODES: Final = 300
MAX_LINKS: Final = 600
MAX_MESSAGES: Final = 400

DiagramKind = Literal["flowchart", "sequence"]


@dataclass(frozen=True, slots=True)
class Diagram:
    """A diagram as words: what it is, its title, and its text version."""

    kind: DiagramKind
    title: str
    #: A flowchart's links (then its unlinked nodes), or a sequence's messages.
    lines: tuple[str, ...]


class _NotADiagram(Exception):
    """The client would say what is wrong; a crawler needs only to know."""


def is_mermaid_info(info: str) -> bool:
    """Whether a fence's info string asks for a diagram: its first word is
    ``mermaid``, in any case."""
    words = info.split(maxsplit=1)
    return bool(words) and words[0].lower() == "mermaid"


# ── Words ───────────────────────────────────────────────────────────────────

_LINE_BREAK: Final = re.compile(r"<br\s*/?>", re.IGNORECASE)
_ENTITY: Final = re.compile(r"#(\d{1,7}|[a-z]+);", re.IGNORECASE)
_NAMED_ENTITIES: Final = {
    "quot": '"',
    "amp": "&",
    "lt": "<",
    "gt": ">",
    "nbsp": "\u00a0",
    "semi": ";",
    "colon": ":",
    "num": "#",
    "apos": "'",
    "lpar": "(",
    "rpar": ")",
    "lsqb": "[",
    "rsqb": "]",
    "lcub": "{",
    "rcub": "}",
    "vert": "|",
}
# What ends an entity code, for a ; that does not end a statement.
_ENTITY_TAIL: Final = re.compile(r"#[0-9a-z]+$", re.IGNORECASE)


def _entity(match: re.Match[str]) -> str:
    code = match[1]
    if code[0].isdigit():
        n = int(code)
        ok = 32 <= n <= 0x10FFFF and not 0xD800 <= n <= 0xDFFF
        return chr(n) if ok else match[0]
    return _NAMED_ENTITIES.get(code.lower(), match[0])


def decode_entities(text: str) -> str:
    """Mermaid's entity codes — ``#quot;``, ``#59;``, ``#9829;`` — decoded."""
    return _ENTITY.sub(_entity, text)


def _clean(raw: str) -> str:
    """A flowchart's text: its quotes and markdown backticks off, decoded."""
    text = raw.strip()
    if len(text) >= 2 and text[0] == '"' and text[-1] == '"':
        text = text[1:-1]
    if len(text) >= 2 and text[0] == "`" and text[-1] == "`":
        text = text[1:-1]
    return decode_entities(text.strip())


def plain_label(text: str) -> str:
    """A label on one line: its ``<br>`` breaks as spaces."""
    return " ".join(_LINE_BREAK.sub(" ", text).split())


def _statements(text: str) -> list[str]:
    """A line split at each ``;`` — but not the one that ends an entity code."""
    parts: list[str] = []
    start = 0
    for i, char in enumerate(text):
        if char == ";" and not _ENTITY_TAIL.search(text, 0, i):
            parts.append(text[start:i])
            start = i + 1
    parts.append(text[start:])
    return parts


def _ends_statement(text: str) -> bool:
    return len(_statements(text)) > 1


def link_arrow(start: bool, end: bool) -> str:
    """The arrow a link reads as in words."""
    if start and end:
        return "↔"
    if start:
        return "←"
    return "→" if end else "—"


# ── The block ───────────────────────────────────────────────────────────────


def _skipped(text: str) -> bool:
    stripped = text.strip()
    return not stripped or stripped.startswith("%%")


def read_diagram(source: str) -> Diagram | None:
    """A mermaid block's source as a diagram, or None when the client would
    not draw it."""
    try:
        return _read(source)
    except _NotADiagram:
        return None


def _read(source: str) -> Diagram:
    lines = re.split(r"\r?\n", source)
    at = 0

    def skip() -> None:
        nonlocal at
        while at < len(lines) and _skipped(lines[at]):
            at += 1

    title = ""
    skip()
    if at < len(lines) and lines[at].strip() == "---":
        end = at + 1
        while end < len(lines) and lines[end].strip() != "---":
            end += 1
        if end >= len(lines):
            raise _NotADiagram
        for line in lines[at + 1 : end]:
            found = re.match(r"\s*title\s*:\s*(.*)$", line, re.IGNORECASE)
            if found:
                title = _clean(re.sub(r"^'(.*)'$", r"\1", found[1]))
        at = end + 1
        skip()
    if at >= len(lines):
        raise _NotADiagram
    head = lines[at]
    word = re.match(r"\s*([^\s;]+)", head)
    keyword = word[1] if word else ""
    if keyword.lower() in ("flowchart", "graph"):
        return _read_flowchart(head, len(keyword), lines[at + 1 :], title)
    if keyword.lower() == "sequencediagram":
        return _read_sequence(head, len(keyword), lines[at + 1 :], title)
    raise _NotADiagram


# ── Flowcharts ──────────────────────────────────────────────────────────────

_DIRECTIONS: Final = frozenset({"TB", "TD", "BT", "LR", "RL", ">", "<", "^", "V"})
# A node's id: letters, digits and _, with a single - or . between them.
_ID: Final = re.compile(r"\w(?:\w|[.-](?=\w))*")
_CLASS_NAME: Final = re.compile(r"[\w-]+", re.ASCII)
_KEYWORD: Final = re.compile(
    r"(subgraph|end|classDef|class|style|linkStyle|click|direction|accTitle|accDescr)"
    r"(?=[\s:;{]|$)"
)
# Each shape's opening and the closings that may end it, longest first.
_OPENERS: Final = (
    ("(((", (")))",)),
    ("((", ("))",)),
    ("([", ("])",)),
    ("(", (")",)),
    ("[[", ("]]",)),
    ("[(", (")]",)),
    ("[/", ("/]", "\\]")),
    ("[\\", ("\\]", "/]")),
    ("[", ("]",)),
    ("{{", ("}}",)),
    ("{", ("}",)),
    (">", ("]",)),
)
_FULL_LINKS: Final = (
    re.compile(r"([<ox]?)(-{2,})([->ox])"),
    re.compile(r"([<ox]?)(={2,})([=>ox])"),
    re.compile(r"([<ox]?)-?(\.+)-([>ox]?)"),
)
_INVISIBLE_LINK: Final = re.compile(r"~{3,}")
_OPEN_LINK: Final = re.compile(r"([<ox]?)(--|==|-\.)")
_CLOSE_LINK: Final = {
    "--": re.compile(r"(-{2,})([->ox])"),
    "==": re.compile(r"(={2,})([=>ox])"),
    "-.": re.compile(r"-?(\.+)-([>ox]?)"),
}
_ENDS: Final = frozenset("<>ox")


@dataclass(slots=True)
class _Link:
    source: str
    target: str
    text: str
    start: bool
    end: bool
    visible: bool


class _Cursor:
    """A line being read, a statement at a time."""

    def __init__(self, text: str) -> None:
        self.text = text
        self.pos = 0

    @property
    def done(self) -> bool:
        return self.pos >= len(self.text)

    def peek(self, n: int = 1) -> str:
        return self.text[self.pos : self.pos + n]

    def skip_space(self) -> None:
        while self.pos < len(self.text) and self.text[self.pos].isspace():
            self.pos += 1

    def take(self, pattern: re.Pattern[str]) -> re.Match[str] | None:
        found = pattern.match(self.text, self.pos)
        if found:
            self.pos = found.end()
        return found

    def rest_of_statement(self) -> str:
        quoted = False
        i = self.pos
        while i < len(self.text):
            char = self.text[i]
            if char == '"':
                quoted = not quoted
            elif char == ";" and not quoted:
                break
            i += 1
        rest = self.text[self.pos : i]
        self.pos = i
        return rest.strip()


class _FlowReader:
    def __init__(self) -> None:
        self.nodes: dict[str, str] = {}
        self.links: list[_Link] = []
        self.subgraphs: dict[str, str] = {}
        self.open = 0
        self.auto = 0

    def statements(self, cur: _Cursor) -> None:
        while True:
            cur.skip_space()
            if cur.done:
                return
            if cur.peek() == ";":
                cur.pos += 1
                continue
            self.statement(cur)
            cur.skip_space()
            if not cur.done and cur.peek() != ";":
                raise _NotADiagram

    def statement(self, cur: _Cursor) -> None:
        keyword = cur.take(_KEYWORD)
        if keyword is None:
            self.link_statement(cur)
            return
        rest = cur.rest_of_statement()
        match keyword[1]:
            case "subgraph":
                self.open_subgraph(rest)
            case "end":
                if rest or not self.open:
                    raise _NotADiagram
                self.open -= 1
            case "classDef":
                if not re.match(r"[\w-]+(?:\s*,\s*[\w-]+)*\s+\S", rest):
                    raise _NotADiagram
            case "class":
                if not re.match(r".+?\s+[\w-]+(?:\s*,\s*[\w-]+)*$", rest):
                    raise _NotADiagram
            case "style":
                if not re.match(r"[^\s,]+\s+\S", rest):
                    raise _NotADiagram
            case _:
                # linkStyle, click, direction, accTitle, accDescr: not words
                # a reader of the list needs.
                pass

    def open_subgraph(self, rest: str) -> None:
        titled = re.match(r"([^\s\[]+)\s*\[(.*)\]$", rest)
        if titled:
            ident, title = titled[1], _clean(titled[2])
        elif re.fullmatch(r"\w[\w.-]*", rest):
            ident, title = rest, rest
        else:
            self.auto += 1
            ident, title = f"\x01subgraph{self.auto}", _clean(rest)
        if ident in self.subgraphs:
            self.auto += 1
            ident = f"{ident}\x01{self.auto}"
        self.subgraphs[ident] = title
        self.open += 1

    def link_statement(self, cur: _Cursor) -> None:
        sources = self.group(cur)
        if sources is None:
            raise _NotADiagram
        while True:
            cur.skip_space()
            if cur.done or cur.peek() == ";":
                return
            link = self.link(cur)
            if link is None:
                raise _NotADiagram
            text, start, end, visible = link
            cur.skip_space()
            targets = self.group(cur)
            if targets is None:
                raise _NotADiagram
            for a in sources:
                for b in targets:
                    self.links.append(_Link(a, b, text, start, end, visible))
            sources = targets

    def group(self, cur: _Cursor) -> list[str] | None:
        first = self.node(cur)
        if first is None:
            return None
        ids = [first]
        while True:
            back = cur.pos
            cur.skip_space()
            if cur.peek() != "&":
                cur.pos = back
                return ids
            cur.pos += 1
            cur.skip_space()
            nxt = self.node(cur)
            if nxt is None:
                raise _NotADiagram
            ids.append(nxt)

    def node(self, cur: _Cursor) -> str | None:
        found = cur.take(_ID)
        if found is None:
            return None
        ident = found[0]
        if ident in ("end", "subgraph"):
            cur.pos -= len(ident)
            return None
        self.nodes.setdefault(ident, ident)
        if cur.peek(2) == "@{":
            raise _NotADiagram
        if cur.peek() in ("[", "(", "{", ">"):
            self.nodes[ident] = self.shape_text(cur)
        while cur.peek(3) == ":::":
            cur.pos += 3
            if cur.take(_CLASS_NAME) is None:
                raise _NotADiagram
        return ident

    def shape_text(self, cur: _Cursor) -> str:
        """A node's text in its shape: the longest opening that is closed on
        the line wins; quoted text may hold anything."""
        start = cur.pos
        candidates = [o for o in _OPENERS if cur.text.startswith(o[0], start)]
        for i, (opening, closings) in enumerate(candidates):
            cur.pos = start + len(opening)
            cur.skip_space()
            if cur.peek() == '"':
                close = cur.text.find('"', cur.pos + 1)
                if close == -1:
                    raise _NotADiagram
                text = cur.text[cur.pos : close + 1]
                cur.pos = close + 1
                cur.skip_space()
                for closing in closings:
                    if cur.text.startswith(closing, cur.pos):
                        cur.pos += len(closing)
                        return _clean(text)
                if i == len(candidates) - 1:
                    raise _NotADiagram
                continue
            best: tuple[int, str] | None = None
            for closing in closings:
                at = cur.text.find(closing, cur.pos)
                if at != -1 and (best is None or at < best[0]):
                    best = (at, closing)
            if best is None:
                continue
            text = cur.text[cur.pos : best[0]]
            cur.pos = best[0] + len(best[1])
            return _clean(text)
        raise _NotADiagram

    def link(self, cur: _Cursor) -> tuple[str, bool, bool, bool] | None:
        for pattern in _FULL_LINKS:
            found = cur.take(pattern)
            if found:
                start, end = found[1] in _ENDS, found[3] in _ENDS
                return self.pipe_text(cur), start, end, True
        if cur.take(_INVISIBLE_LINK):
            self.pipe_text(cur)
            return "", False, False, False
        opening = cur.take(_OPEN_LINK)
        if opening is None:
            return None
        close = _CLOSE_LINK[opening[2]].search(cur.text, cur.pos)
        between = cur.text[cur.pos : close.start()] if close else ""
        if close is None or (_ends_statement(between) and '"' not in between):
            raise _NotADiagram
        cur.pos = close.end()
        return _clean(between), opening[1] in _ENDS, close[2] in _ENDS, True

    def pipe_text(self, cur: _Cursor) -> str:
        back = cur.pos
        cur.skip_space()
        if cur.peek() != "|":
            cur.pos = back
            return ""
        inner = cur.pos + 1
        while inner < len(cur.text) and cur.text[inner].isspace():
            inner += 1
        # Quoted text may hold a pipe of its own.
        quoted = cur.text[inner : inner + 1] == '"'
        quote_end = cur.text.find('"', inner + 1) if quoted else -1
        close = cur.text.find("|", cur.pos + 1 if quote_end == -1 else quote_end)
        if close == -1:
            raise _NotADiagram
        text = _clean(cur.text[cur.pos + 1 : close])
        cur.pos = close + 1
        return text

    def lines(self) -> tuple[str, ...]:
        # A subgraph's id named as a node is the subgraph: its title wins.
        names = {**self.nodes, **self.subgraphs}

        def name(ident: str) -> str:
            return plain_label(names.get(ident, "")) or ident

        linked: set[str] = set()
        out: list[str] = []
        for link in self.links:
            if not link.visible:
                continue
            linked.update((link.source, link.target))
            arrow = link_arrow(link.start, link.end)
            text = plain_label(link.text)
            label = f": {text}" if text else ""
            out.append(f"{name(link.source)} {arrow} {name(link.target)}{label}")
        out.extend(
            name(ident)
            for ident in self.nodes
            if ident not in linked and ident not in self.subgraphs
        )
        return tuple(out)


def _read_flowchart(head: str, keyword: int, body: list[str], title: str) -> Diagram:
    flow = _FlowReader()
    cur = _Cursor(head)
    cur.skip_space()
    cur.pos += keyword
    cur.skip_space()
    if not cur.done and cur.peek() != ";":
        direction = cur.take(re.compile(r"\S+?(?=;|\s|$)"))
        if direction is None or direction[0].upper() not in _DIRECTIONS:
            raise _NotADiagram
    cur.skip_space()
    if not cur.done:
        if cur.peek() != ";":
            raise _NotADiagram
        flow.statements(cur)

    skipping = False
    for line in body:
        if skipping:
            skipping = "}" not in line
            continue
        if _skipped(line):
            continue
        if re.match(r"\s*accDescr\s*\{", line):
            skipping = "}" not in line
            continue
        flow.statements(_Cursor(line))

    if flow.open:
        raise _NotADiagram
    nodes = [ident for ident in flow.nodes if ident not in flow.subgraphs]
    if not nodes and not flow.subgraphs:
        raise _NotADiagram
    if len(nodes) > MAX_NODES or len(flow.links) > MAX_LINKS:
        raise _NotADiagram
    return Diagram(kind="flowchart", title=title, lines=flow.lines())


# ── Sequence diagrams ───────────────────────────────────────────────────────

_MESSAGE: Final = re.compile(
    r"(.+?)\s*(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)"
    r"\s*([+-]?)\s*([^:]+?)\s*(?::(.*))?"
)
_PARTICIPANT: Final = re.compile(
    r"(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?", re.IGNORECASE
)
_NOTE: Final = re.compile(
    r"note\s+(left\s+of|right\s+of|over)\s+([^:]+?)\s*:(.*)", re.IGNORECASE
)
_BLOCK: Final = re.compile(
    r"(loop|alt|opt|par|critical|break|rect|box)(?:\s+(.*))?", re.IGNORECASE
)
_SECTION: Final = re.compile(r"(else|and|option)(?:\s+(.*))?", re.IGNORECASE)
_SECTION_OF: Final = {"else": "alt", "and": "par", "option": "critical"}
_AUTONUMBER: Final = re.compile(
    r"autonumber(?:\s+off|\s+\d+(?:\s+\d+)?)?", re.IGNORECASE
)
_ACTIVATION: Final = re.compile(r"(activate|deactivate)\s+(.+)", re.IGNORECASE)
_READ_PAST: Final = re.compile(
    r"(?i:(?:links?|properties|details)\s*:|destroy\s)|acc(?:Title|Descr)\s*:"
)


def _read_sequence(head: str, keyword: int, body: list[str], title: str) -> Diagram:
    statements: list[str] = []
    after = head.strip()[keyword:].strip()
    if after:
        if not after.startswith(";"):
            raise _NotADiagram
        statements.extend(_statements(after[1:]))
    skipping = False
    for line in body:
        if skipping:
            skipping = "}" not in line
            continue
        if _skipped(line):
            continue
        if re.match(r"\s*accDescr\s*\{", line):
            skipping = "}" not in line
            continue
        statements.extend(_statements(line))

    labels: dict[str, str] = {}
    active: dict[str, int] = {}
    blocks: list[str] = []
    messages: list[tuple[str, str, str, bool]] = []

    def meet(ident: str) -> str:
        name = ident.strip()
        labels.setdefault(name, decode_entities(name))
        return name

    def deactivate(ident: str) -> None:
        if not active.get(ident):
            raise _NotADiagram
        active[ident] -= 1

    for raw in statements:
        text = raw.strip()
        if not text or text.startswith("%%"):
            continue
        if found := re.fullmatch(r"title(?:\s*:\s*|\s+)(.*)", text, re.IGNORECASE):
            title = decode_entities(found[1].strip())
        elif _AUTONUMBER.fullmatch(text):
            pass
        elif found := _PARTICIPANT.fullmatch(text):
            ident = meet(found[2])
            if found[3] is not None:
                labels[ident] = decode_entities(found[3].strip())
        elif found := _ACTIVATION.fullmatch(text):
            ident = meet(found[2])
            if found[1].lower() == "deactivate":
                deactivate(ident)
            else:
                active[ident] = active.get(ident, 0) + 1
        elif re.match(r"note\b", text, re.IGNORECASE):
            note = _NOTE.fullmatch(text)
            if note is None:
                raise _NotADiagram
            over = [s.strip() for s in note[2].split(",")]
            most = 2 if note[1].lower() == "over" else 1
            if any(not s for s in over) or len(over) > most:
                raise _NotADiagram
            for ident in over:
                meet(ident)
        elif found := _BLOCK.fullmatch(text):
            blocks.append(found[1].lower())
        elif found := _SECTION.fullmatch(text):
            if not blocks or blocks[-1] != _SECTION_OF[found[1].lower()]:
                raise _NotADiagram
        elif re.fullmatch(r"end", text, re.IGNORECASE):
            if not blocks:
                raise _NotADiagram
            blocks.pop()
        elif _READ_PAST.match(text):
            # A participant's menu or end, a description for a screen reader:
            # not in the list.
            pass
        elif found := _MESSAGE.fullmatch(text):
            source, target = meet(found[1]), meet(found[4])
            if found[3] == "+":
                active[target] = active.get(target, 0) + 1
            elif found[3] == "-":
                deactivate(source)
            both = found[2].startswith("<<")
            message = decode_entities((found[5] or "").strip())
            messages.append((source, target, message, both))
            if len(messages) > MAX_MESSAGES:
                raise _NotADiagram
        else:
            raise _NotADiagram

    if blocks or not labels:
        raise _NotADiagram
    lines = []
    for source, target, message, both in messages:
        arrow = "↔" if both else "→"
        text = plain_label(message)
        label = f": {text}" if text else ""
        ends = f"{plain_label(labels[source])} {arrow} {plain_label(labels[target])}"
        lines.append(f"{ends}{label}")
    return Diagram(kind="sequence", title=title, lines=tuple(lines))
