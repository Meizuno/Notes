"""A mermaid block read by the client's rules (client/src/lib/mermaid-spec.ts
and its tests), for the text version a crawler is given: a block is a
diagram in both places or in neither."""

import re
from pathlib import Path

import pytest

from notes.shared.diagrams import (
    MAX_NODES,
    MERMAID_KEYWORDS,
    Diagram,
    decode_entities,
    is_mermaid_info,
    plain_label,
    read_diagram,
)


def _diagram(source: str) -> Diagram:
    diagram = read_diagram(source)
    assert diagram is not None
    return diagram


def _lines(source: str) -> tuple[str, ...]:
    return _diagram(source).lines


def test_the_types_drawn_are_the_clients() -> None:
    client = Path(__file__).resolve().parents[3] / "client/src/lib/mermaid-spec.ts"
    if not client.exists():
        pytest.skip("the client is not beside the server")
    found = re.search(
        r"export const MERMAID_KEYWORDS = \[(.*?)\] as const;", client.read_text()
    )
    assert found is not None
    assert tuple(re.findall(r'"([^"]+)"', found[1])) == MERMAID_KEYWORDS


def test_a_fence_is_a_diagram_by_the_first_word_of_its_info_string() -> None:
    assert is_mermaid_info("mermaid")
    assert is_mermaid_info(" Mermaid  title=x")
    assert not is_mermaid_info("mermaids")
    assert not is_mermaid_info("")


def test_a_flowchart_reads_as_its_links_by_their_nodes_words() -> None:
    diagram = _diagram(
        "%% a comment\n"
        "flowchart LR\n"
        "  A[Write<br>it] -->|ready| B{Good?}\n"
        "  B -- no --> A\n"
        "  B == yes ==> C([Publish])\n"
        "  C -. later .-> D[(Archive)]\n"
        "  B <--> E; E --- F\n"
        "  F ~~~ G\n"
        "  H((Alone))\n"
        "  I <--- J\n"
    )
    assert diagram.kind == "flowchart"
    assert diagram.lines == (
        "Write it → Good?: ready",
        "Good? → Write it: no",
        "Good? → Publish: yes",
        "Publish → Archive: later",
        "Good? ↔ E",
        "E — F",
        "I ← J",
        "G",
        "Alone",
    )


def test_every_shape_gives_its_text() -> None:
    shapes = [
        "a[rect]",
        "a(rect)",
        "a([rect])",
        "a[[rect]]",
        "a[(rect)]",
        "a((rect))",
        "a(((rect)))",
        "a>rect]",
        "a{rect}",
        "a{{rect}}",
        "a[/rect/]",
        "a[\\rect\\]",
        "a[/rect\\]",
        "a[\\rect/]",
        'a["rect"]',
    ]
    for shape in shapes:
        assert _lines(f"flowchart TD\n  {shape}") == ("rect",), shape


def test_quoted_text_holds_brackets_and_entities_are_decoded() -> None:
    assert _lines('graph TD\n  a["f(x) = [1] {ok}"] -->|"a | b"| b') == (
        "f(x) = [1] {ok} → b: a | b",
    )
    assert _lines("graph TD\n  a[Say #quot;hi#quot; #9829; #59;]") == ('Say "hi" ♥ ;',)
    assert decode_entities("#999999999; #unknown; #31;") == "#999999999; #unknown; #31;"


def test_every_kind_of_link_reads_by_which_way_it_points() -> None:
    kinds = {
        "-->": "→",
        "---": "—",
        "-.->": "→",
        "-.-": "—",
        "==>": "→",
        "===": "—",
        "--o": "→",
        "--x": "→",
        "<-->": "↔",
        "o--o": "↔",
        "x--x": "↔",
        "--->": "→",
        "-..->": "→",
    }
    for link, arrow in kinds.items():
        assert _lines(f"flowchart LR\n  A {link} B") == (f"A {arrow} B",), link


def test_chains_and_groups_link_every_node_to_every_next() -> None:
    assert _lines("flowchart LR\n  A & B --> C & D\n  C --> E --> F") == (
        "A → C",
        "A → D",
        "B → C",
        "B → D",
        "C → E",
        "E → F",
    )


def test_subgraphs_hold_nodes_and_are_named_by_their_title() -> None:
    assert _lines(
        "flowchart TB\n"
        "  subgraph outer [The outside]\n"
        "    A --> B\n"
        "    subgraph inner\n"
        "      C\n"
        "    end\n"
        "  end\n"
        "  X --> outer\n"
    ) == ("A → B", "X → The outside", "C")


def test_styles_and_what_is_not_drawn_are_read_past() -> None:
    assert _lines(
        "---\n"
        "title: Flow\n"
        "---\n"
        "flowchart LR\n"
        "  A:::warn --> B\n"
        "  classDef warn fill:#f9f,stroke:#333\n"
        "  class A,B warn\n"
        "  style B fill:url(javascript:alert(1))\n"
        "  linkStyle 0 stroke:#ff3\n"
        '  click A "https://example.com"\n'
        "  accTitle: A title\n"
        "  accDescr {\n"
        "    a description\n"
        "  }\n"
    ) == ("A → B",)
    assert _diagram("---\ntitle: Flow\n---\nflowchart LR\n  A").title == "Flow"


def test_a_sequence_reads_as_its_messages_in_order() -> None:
    diagram = _diagram(
        "sequenceDiagram\n"
        "  title Greeting\n"
        "  autonumber\n"
        "  participant A as Alice\n"
        "  actor B as Bob\n"
        "  A->>+B: Hello<br>there\n"
        "  loop Every minute\n"
        "    alt fine\n"
        "      B-->>A: Fine\n"
        "    else\n"
        "      B--xA: Sick\n"
        "    end\n"
        "  end\n"
        "  Note over A,B: not a message\n"
        "  B-->>-A: Bye; A-)C: later #59; much later\n"
        "  A<<->>B\n"
        "  rect rgb(1, 2, 3)\n"
        "    C->>C: think\n"
        "  end\n"
    )
    assert diagram.kind == "sequence"
    assert diagram.title == "Greeting"
    assert diagram.lines == (
        "Alice → Bob: Hello there",
        "Bob → Alice: Fine",
        "Bob → Alice: Sick",
        "Bob → Alice: Bye",
        "Alice → C: later ; much later",
        "Alice ↔ Bob",
        "C → C: think",
    )


@pytest.mark.parametrize(
    "source",
    [
        "",
        "%% nothing\n",
        "flowchart TD",
        "A --> B",
        "pie\n  a: 1",
        "classDiagram\n  A <|-- B",
        "---\ntitle: x\nflowchart TD\n  A",
        "flowchart XY\n  A",
        "flowchart TD\n  A[Start] --> B\n  B --> C(Not closed",
        "flowchart TD\n  A@{ shape: star }",
        'flowchart TD\n  A("text"]',
        'flowchart TD\n  A["never closed]',
        "flowchart TD\n  A -->|label B",
        "flowchart TD\n  A -- text B",
        "flowchart TD\n  A --> B C",
        "flowchart TD\n  A -->",
        "flowchart TD\n  A & --> B",
        "flowchart TD\n  A --> B\n  end",
        "flowchart TD\n  subgraph one\n    A",
        "flowchart TD\n  A\n  classDef warn",
        "sequenceDiagram",
        "sequenceDiagram\n  A->>B: hi\n  this is not a statement",
        "sequenceDiagram\n  Note A: x",
        "sequenceDiagram\n  loop x\n  else y\n  end",
        "sequenceDiagram\n  A->>B: x\n  end",
        "sequenceDiagram\n  loop forever\n    A->>B: x",
        "sequenceDiagram\n  A->>B: go\n  deactivate B",
    ],
)
def test_what_the_client_would_not_draw_is_not_a_diagram(source: str) -> None:
    assert read_diagram(source) is None


def test_a_diagram_too_large_to_draw_is_not_one() -> None:
    nodes = "\n".join(f"  n{i}" for i in range(MAX_NODES + 1))
    assert read_diagram(f"flowchart TD\n{nodes}") is None


def test_a_label_reads_on_one_line() -> None:
    assert plain_label("  one<br>two<BR/>three <br />  four ") == "one two three four"
