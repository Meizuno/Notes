import { describe, expect, it } from "vitest";

import {
  DIAGRAM_ERRORS,
  fillText,
  flowchartLines,
  MAX_NODES,
  parseDiagram,
  parsePaint,
  safeColour,
  sequenceLines,
  type Flowchart,
  type Message,
  type Sequence,
  type SequenceItem,
} from "../mermaid-spec";

const lines = (...rows: string[]) => rows.join("\n");

function flow(source: string): Flowchart {
  const parsed = parseDiagram(source);
  if (!parsed.ok) throw new Error(`expected a flowchart, got: ${parsed.unsupported ? parsed.type : parsed.error}`);
  if (parsed.diagram.kind !== "flowchart") throw new Error("expected a flowchart");
  return parsed.diagram;
}

function seq(source: string): Sequence {
  const parsed = parseDiagram(source);
  if (!parsed.ok) throw new Error(`expected a sequence, got: ${parsed.unsupported ? parsed.type : parsed.error}`);
  if (parsed.diagram.kind !== "sequence") throw new Error("expected a sequence");
  return parsed.diagram;
}

function error(source: string): string {
  const parsed = parseDiagram(source);
  if (parsed.ok || parsed.unsupported) throw new Error("expected an error");
  return parsed.error;
}

const node = (chart: Flowchart, id: string) => chart.nodes.find((n) => n.id === id)!;
const messages = (items: SequenceItem[]): Message[] =>
  items.flatMap((i) => (i.kind === "message" ? [i] : i.kind === "block" ? i.sections.flatMap((s) => messages(s.items)) : []));

describe("a mermaid block's first line", () => {
  it("names a flowchart (flowchart or graph) and its direction, top to bottom by default", () => {
    expect(flow("flowchart\nA").direction).toBe("TB");
    expect(flow("graph TD\nA").direction).toBe("TB");
    expect(flow("flowchart TB\nA").direction).toBe("TB");
    expect(flow("flowchart BT\nA").direction).toBe("BT");
    expect(flow("graph LR\nA").direction).toBe("LR");
    expect(flow("flowchart RL\nA").direction).toBe("RL");
  });

  it("may come after blank lines, comments and an init directive, and carry statements after a ;", () => {
    const chart = flow(lines("", "%% a comment", "%%{init: {'theme': 'dark'}}%%", "graph TD;A-->B;B-->C"));
    expect(chart.links.map((l) => `${l.from}${l.to}`)).toEqual(["AB", "BC"]);
  });

  it("refuses a direction it does not know, by its line", () => {
    expect(error("\n\nflowchart XY\nA")).toBe(fillText(DIAGRAM_ERRORS.badDirection, { line: 3, value: "XY" }));
  });

  it("takes a title from YAML front matter", () => {
    expect(flow(lines("---", "title: Order flow", "config: x", "---", "flowchart LR", "A --> B")).title).toBe("Order flow");
    expect(error(lines("---", "title: x", "flowchart LR"))).toBe(fillText(DIAGRAM_ERRORS.frontMatter, { line: 1 }));
  });

  it("names Mermaid's other types as not supported yet, and anything else as a mistake", () => {
    for (const type of ["pie", "classDiagram", "stateDiagram-v2", "gantt", "erDiagram", "mindmap", "C4Context"]) {
      expect(parseDiagram(`${type}\n  x`)).toEqual({ ok: false, unsupported: true, type });
    }
    expect(error("A --> B")).toBe(fillText(DIAGRAM_ERRORS.unknownType, { line: 1, word: "A" }));
    expect(error("")).toBe(fillText(DIAGRAM_ERRORS.empty));
    expect(error("%% only a comment\n\n")).toBe(fillText(DIAGRAM_ERRORS.empty));
  });
});

describe("a flowchart's nodes", () => {
  it("are drawn in every shape Mermaid has", () => {
    const shapes: [string, string, string][] = [
      ["a", "rect", "a"],
      ["a[rect]", "rect", "rect"],
      ["a(round)", "round", "round"],
      ["a([stadium])", "stadium", "stadium"],
      ["a[[subroutine]]", "subroutine", "subroutine"],
      ["a[(cylinder)]", "cylinder", "cylinder"],
      ["a((circle))", "circle", "circle"],
      ["a(((double)))", "doublecircle", "double"],
      ["a>asymmetric]", "asymmetric", "asymmetric"],
      ["a{rhombus}", "rhombus", "rhombus"],
      ["a{{hexagon}}", "hexagon", "hexagon"],
      ["a[/parallelogram/]", "parallelogram", "parallelogram"],
      ["a[\\alt\\]", "parallelogramAlt", "alt"],
      ["a[/trapezoid\\]", "trapezoid", "trapezoid"],
      ["a[\\alt trapezoid/]", "trapezoidAlt", "alt trapezoid"],
    ];
    for (const [source, shape, text] of shapes) {
      const n = node(flow(`flowchart TD\n  ${source}`), "a");
      expect([source, n.shape, n.text]).toEqual([source, shape, text]);
    }
  });

  it("hold any character in double quotes, the shape's own brackets too", () => {
    expect(node(flow('flowchart TD\n  a["f(x) = [1, 2] {ok}"]'), "a").text).toBe("f(x) = [1, 2] {ok}");
    expect(node(flow('flowchart TD\n  a(["quoted ) stadium"])'), "a")).toMatchObject({ shape: "stadium", text: "quoted ) stadium" });
    expect(node(flow('flowchart TD\n  a{"a; b"} --> b'), "a").text).toBe("a; b");
  });

  it("decode Mermaid's entity codes, and keep <br> as a line break", () => {
    expect(node(flow("flowchart TD\n  a[Say #quot;hi#quot; #9829; #59;]"), "a").text).toBe('Say "hi" ♥ ;');
    expect(node(flow("flowchart TD\n  a[one<br>two<br/>three]"), "a").text).toBe("one<br>two<br/>three");
  });

  it("keep the text of their first definition when named again bare, and take a later one's", () => {
    const chart = flow(lines("flowchart TD", "  a[Start] --> b", "  b --> a", "  b{Check}"));
    expect(node(chart, "a")).toMatchObject({ text: "Start", shape: "rect" });
    expect(node(chart, "b")).toMatchObject({ text: "Check", shape: "rhombus" });
    expect(chart.nodes.map((n) => n.id)).toEqual(["a", "b"]);
  });

  it("have ids of letters, digits, _ and single - or . inside", () => {
    const chart = flow("flowchart LR\n  api-gateway --> db.primary --> Ünïcode_1");
    expect(chart.nodes.map((n) => n.id)).toEqual(["api-gateway", "db.primary", "Ünïcode_1"]);
  });
});

describe("a flowchart's links", () => {
  it("come in every kind Mermaid has", () => {
    const kinds: [string, string, string, string][] = [
      ["-->", "solid", "none", "arrow"],
      ["---", "solid", "none", "none"],
      ["-.->", "dotted", "none", "arrow"],
      ["-.-", "dotted", "none", "none"],
      ["==>", "thick", "none", "arrow"],
      ["===", "thick", "none", "none"],
      ["--o", "solid", "none", "circle"],
      ["--x", "solid", "none", "cross"],
      ["<-->", "solid", "arrow", "arrow"],
      ["o--o", "solid", "circle", "circle"],
      ["x--x", "solid", "cross", "cross"],
      ["<==>", "thick", "arrow", "arrow"],
      ["~~~", "invisible", "none", "none"],
    ];
    for (const [link, line, start, end] of kinds) {
      const [l] = flow(`flowchart LR\n  A ${link} B`).links;
      expect([link, l!.line, l!.start, l!.end]).toEqual([link, line, start, end]);
    }
  });

  it("are the same kind when written longer, and span more ranks", () => {
    const [a, b, c, d] = flow("flowchart LR\n  A ---> B\n  A -..-> C\n  A ====> D\n  A --> E").links;
    expect([a!.line, a!.end, a!.length]).toEqual(["solid", "arrow", 2]);
    expect([b!.line, b!.end, b!.length]).toEqual(["dotted", "arrow", 2]);
    expect([c!.line, c!.end, c!.length]).toEqual(["thick", "arrow", 3]);
    expect(d!.length).toBe(1);
  });

  it("carry their text between pipes or inside the link", () => {
    const chart = flow(
      lines(
        "flowchart LR",
        "  A -->|pipes| B",
        "  A --> |spaced| C",
        '  A -->|"quoted | pipe"| D',
        "  A -- dashes --> E",
        "  A -. dots .-> F",
        "  A == bold ==> G",
        "  A -- open --- H",
        "  A x-- crossed --x I",
      ),
    );
    expect(chart.links.map((l) => l.text)).toEqual(["pipes", "spaced", "quoted | pipe", "dashes", "dots", "bold", "open", "crossed"]);
    expect(chart.links.map((l) => l.line)).toEqual(["solid", "solid", "solid", "solid", "dotted", "thick", "solid", "solid"]);
    expect(chart.links.map((l) => l.end)).toEqual(["arrow", "arrow", "arrow", "arrow", "arrow", "arrow", "none", "cross"]);
    expect(chart.links.at(-1)!.start).toBe("cross");
  });

  it("chain, and link every node of a group to every node of the next", () => {
    expect(flow("flowchart LR\n  A --> B -->|two| C").links.map((l) => `${l.from}${l.to}${l.text}`)).toEqual(["AB", "BCtwo"]);
    expect(flow("flowchart LR\n  A & B --> C & D").links.map((l) => `${l.from}${l.to}`)).toEqual(["AC", "AD", "BC", "BD"]);
    expect(flow("flowchart LR\n  A[a] & B(b) --> C").nodes.map((n) => n.shape)).toEqual(["rect", "round", "rect"]);
  });

  it("are statements a ; or a new line ends", () => {
    expect(flow("flowchart LR\n  A --> B; B --> C;\n  C --> A").links).toHaveLength(3);
  });
});

describe("a flowchart's subgraphs", () => {
  it("hold the nodes named inside them, nested, with an id and a title", () => {
    const chart = flow(
      lines(
        "flowchart TB",
        "  X --> A",
        "  subgraph outer [The outside]",
        "    A --> B",
        "    subgraph inner",
        "      B --> C",
        "    end",
        "  end",
        "  subgraph Two words",
        "    D",
        "  end",
        '  subgraph "Quoted title"',
        "  end",
      ),
    );
    expect(chart.subgraphs.map((s) => [s.title, s.parent])).toEqual([
      ["The outside", null],
      ["inner", "outer"],
      ["Two words", null],
      ["Quoted title", null],
    ]);
    expect(chart.subgraphs[0]!.id).toBe("outer");
    // B is named in both: the inner subgraph closes first and claims it.
    expect(Object.fromEntries(chart.nodes.map((n) => [n.id, n.parent]))).toEqual({
      X: null,
      A: "outer",
      B: "inner",
      C: "inner",
      D: chart.subgraphs[2]!.id,
    });
  });

  it("may be linked to by their id: the id is the subgraph's, not a node's", () => {
    const chart = flow(lines("flowchart LR", "  subgraph one", "    a1", "  end", "  start --> one"));
    expect(chart.nodes.map((n) => n.id)).toEqual(["a1", "start"]);
    expect(chart.links[0]).toMatchObject({ from: "start", to: "one" });
  });

  it("say so when one is not closed, or an end closes nothing, by the line", () => {
    expect(error(lines("flowchart TB", "  subgraph one", "    a", "  subgraph two", "    b", "  end"))).toBe(
      fillText(DIAGRAM_ERRORS.unclosedSubgraph, { line: 2, name: "one" }),
    );
    expect(error(lines("flowchart TB", "  a --> b", "  end"))).toBe(fillText(DIAGRAM_ERRORS.endWithoutSubgraph, { line: 3 }));
  });
});

describe("a flowchart's styles", () => {
  it("paint nodes from classDef, class, ::: and style, in that order, default first", () => {
    const chart = flow(
      lines(
        "flowchart LR",
        "  A:::warn --> B --> C",
        "  classDef warn fill:#fde68a,stroke:#d97706,color:#78350f,stroke-width:2px,stroke-dasharray:5 5",
        "  classDef default fill:white",
        "  classDef a,b stroke:red",
        "  class B,C a",
        "  style C fill:rgb(1, 2, 3),stroke-width:3",
      ),
    );
    expect(node(chart, "A").paint).toEqual({
      fill: "#fde68a",
      stroke: "#d97706",
      color: "#78350f",
      strokeWidth: 2,
      strokeDasharray: "5 5",
    });
    expect(node(chart, "B").paint).toEqual({ fill: "white", stroke: "red" });
    expect(node(chart, "C").paint).toEqual({ fill: "rgb(1, 2, 3)", stroke: "red", strokeWidth: 3 });
  });

  it("paint a subgraph by its id", () => {
    const chart = flow(lines("flowchart LR", "  subgraph s1", "    a", "  end", "  style s1 fill:#eef,stroke:#99f"));
    expect(chart.subgraphs[0]!.paint).toEqual({ fill: "#eef", stroke: "#99f" });
  });

  it("let only five properties through, each only with a value of the form allowed", () => {
    expect(
      parsePaint(
        [
          "fill:url(javascript:alert(1))",
          "stroke:expression(alert(1))",
          "color:red;background:url(x)",
          "font-size:40px",
          "stroke-width:2em",
          "stroke-dasharray:5 5;x",
          "fill:var(--x)",
          "fill:calc(1px)",
          "fill:#12345",
          "stroke:rgb(1,2,3) url(x)",
          "color:#fff\" onload=\"alert(1)",
        ].join(","),
      ),
    ).toEqual({});
    expect(parsePaint("stroke-width:100px,stroke-dasharray:1 2 3 4 5 6 7 8 9")).toEqual({});
    expect(parsePaint("fill:none,stroke:transparent,color:RebeccaPurple,stroke-width:1.5px,stroke-dasharray:4 2")).toEqual({
      fill: "none",
      stroke: "transparent",
      color: "rebeccapurple",
      strokeWidth: 1.5,
      strokeDasharray: "4 2",
    });
  });

  it("know a colour by hex, rgb(), hsl() of numbers, or name", () => {
    for (const ok of ["#abc", "#abcd", "#aabbcc", "#aabbccdd", "rgb(1,2,3)", "rgba(1, 2, 3, 0.5)", "hsl(120 50% 50% / 0.5)", "hsla(120deg,50%,50%,.5)", "navy"]) {
      expect(safeColour(ok), ok).not.toBeNull();
    }
    for (const bad of ["#ab", "rgb(1,2)", "rgb(a,b,c)", "rgb(1,2,3", "notacolour", "url(#x)", "rgb(calc(1),2,3)", "currentColor"]) {
      expect(safeColour(bad), bad).toBeNull();
    }
  });

  it("read past what styles links, links to pages or describes the picture otherwise", () => {
    const chart = flow(
      lines(
        "flowchart LR",
        "  A --> B",
        "  linkStyle 0 stroke:#ff3,stroke-width:4px",
        '  click A "https://example.com" "Tooltip"',
        "  click B callback",
        "  accTitle: A title",
        "  accDescr: A description",
        "  accDescr {",
        "    lines of description",
        "  }",
        "  direction LR",
        "  B --> C",
      ),
    );
    expect(chart.links).toHaveLength(2);
    expect(chart.nodes.map((n) => n.id)).toEqual(["A", "B", "C"]);
  });

  it("say how to write a style statement that cannot be read", () => {
    expect(error("flowchart LR\n  A\n  classDef warn")).toBe(
      fillText(DIAGRAM_ERRORS.badStatement, { line: 3, example: "classDef warn fill:#fde68a,stroke:#d97706" }),
    );
  });
});

describe("a flowchart that cannot be read", () => {
  it("says which line is wrong and how, never throwing", () => {
    const cases: [string, string][] = [
      [lines("flowchart TD", "  A[Start] --> B", "  B --> C(Not closed"), fillText(DIAGRAM_ERRORS.unclosedText, { line: 3, id: "C", close: ")" })],
      [lines("flowchart TD", "  A[[Half"), fillText(DIAGRAM_ERRORS.unclosedText, { line: 2, id: "A", close: "]]" })],
      [lines("flowchart TD", "  A@{ shape: star }"), fillText(DIAGRAM_ERRORS.unknownShape, { line: 2, id: "A", shape: "@{ … }" })],
      [lines("flowchart TD", '  A("text"]'), fillText(DIAGRAM_ERRORS.unknownShape, { line: 2, id: "A", shape: "( … ]" })],
      [lines("flowchart TD", '  A["never closed]'), fillText(DIAGRAM_ERRORS.unclosedQuote, { line: 2 })],
      [lines("flowchart TD", "  A -->|label B"), fillText(DIAGRAM_ERRORS.unclosedLabel, { line: 2 })],
      [lines("flowchart TD", "  A -- text B"), fillText(DIAGRAM_ERRORS.unclosedLink, { line: 2, close: "-->" })],
      [lines("flowchart TD", "  A --> B C"), fillText(DIAGRAM_ERRORS.unexpected, { line: 2, text: "C" })],
      [lines("flowchart TD", "  A(a) b)"), fillText(DIAGRAM_ERRORS.unexpected, { line: 2, text: "b)" })],
      [lines("flowchart TD", "  A --> B)"), fillText(DIAGRAM_ERRORS.unexpectedBracket, { line: 2, text: ")" })],
      [lines("flowchart TD", "  A -->"), fillText(DIAGRAM_ERRORS.missingNode, { line: 2, text: "-->" })],
      [lines("flowchart TD", "  A & --> B"), fillText(DIAGRAM_ERRORS.missingNode, { line: 2, text: "&" })],
      [lines("flowchart TD", "  --> B"), fillText(DIAGRAM_ERRORS.unexpected, { line: 2, text: "-->" })],
    ];
    for (const [source, message] of cases) expect(error(source), source).toBe(message);
  });

  it("counts lines from the top of the block, blank and comment lines included", () => {
    expect(error(lines("", "%% note", "flowchart TD", "", "  A --> B C"))).toBe(fillText(DIAGRAM_ERRORS.unexpected, { line: 5, text: "C" }));
  });

  it("is too large past a limit", () => {
    const many = Array.from({ length: MAX_NODES + 1 }, (_, i) => `  n${i}`);
    expect(error(lines("flowchart TD", ...many))).toBe(fillText(DIAGRAM_ERRORS.tooManyNodes, { count: MAX_NODES + 1, max: MAX_NODES }));
  });

  it("never throws, whatever the text", () => {
    const junk = ["flowchart TD\n  ((((", "graph\n  A-->", "flowchart\n ]]]]", "flowchart\n A[\"", "graph LR\n A--", "flowchart\n &&&", "sequenceDiagram\n ->>", "sequenceDiagram\n Note", "graph\n A-.", "flowchart\n A:::"];
    for (const source of junk) expect(() => parseDiagram(source), source).not.toThrow();
  });
});

describe("a sequence diagram", () => {
  it("has its participants in the order they first appear, declared or not", () => {
    const s = seq(
      lines(
        "sequenceDiagram",
        "  participant A as Alice",
        "  B->>C: hi",
        "  actor D as Dana",
        "  participant B as Bob",
        "  C->>A: back",
      ),
    );
    expect(s.participants).toEqual([
      { id: "A", label: "Alice", actor: false },
      { id: "B", label: "Bob", actor: false },
      { id: "C", label: "C", actor: false },
      { id: "D", label: "Dana", actor: true },
    ]);
  });

  it("knows every kind of message", () => {
    const arrows: [string, boolean, string, boolean][] = [
      ["->", false, "none", false],
      ["-->", true, "none", false],
      ["->>", false, "arrow", false],
      ["-->>", true, "arrow", false],
      ["-x", false, "cross", false],
      ["--x", true, "cross", false],
      ["-)", false, "open", false],
      ["--)", true, "open", false],
      ["<<->>", false, "arrow", true],
      ["<<-->>", true, "arrow", true],
    ];
    for (const [arrow, dotted, head, both] of arrows) {
      const [m] = messages(seq(`sequenceDiagram\n  Alice${arrow}Bob: Hello there`).items);
      expect([arrow, m!.from, m!.to, m!.text, m!.dotted, m!.head, m!.both]).toEqual([arrow, "Alice", "Bob", "Hello there", dotted, head, both]);
    }
  });

  it("reads a message to itself, one without text, and names with spaces and dashes", () => {
    const ms = messages(seq(lines("sequenceDiagram", "  web-app ->> web-app: think", "  Big Server-->>Client", "  A->>B: a: b")).items);
    expect(ms.map((m) => [m.from, m.to, m.text])).toEqual([
      ["web-app", "web-app", "think"],
      ["Big Server", "Client", ""],
      ["A", "B", "a: b"],
    ]);
  });

  it("activates with +, deactivates with -, and with activate and deactivate", () => {
    const s = seq(lines("sequenceDiagram", "  A->>+B: go", "  activate A", "  B-->>-A: done", "  deactivate A"));
    const [go, done] = messages(s.items);
    expect([go!.activate, go!.deactivate, done!.activate, done!.deactivate]).toEqual([true, false, false, true]);
    expect(s.items.filter((i) => i.kind !== "message")).toEqual([
      { kind: "activate", participant: "A" },
      { kind: "deactivate", participant: "A" },
    ]);
    expect(error(lines("sequenceDiagram", "  A->>B: go", "  deactivate B"))).toBe(fillText(DIAGRAM_ERRORS.notActive, { line: 3, name: "B" }));
    expect(error(lines("sequenceDiagram", "  A->>-B: go"))).toBe(fillText(DIAGRAM_ERRORS.notActive, { line: 2, name: "A" }));
  });

  it("has notes to the left, the right, over one or over two", () => {
    const s = seq(
      lines("sequenceDiagram", "  Note left of A: one", "  note right of B: two", "  Note over A: three", "  Note over A, B: four"),
    );
    expect(s.items).toEqual([
      { kind: "note", placement: "left", over: ["A"], text: "one" },
      { kind: "note", placement: "right", over: ["B"], text: "two" },
      { kind: "note", placement: "over", over: ["A"], text: "three" },
      { kind: "note", placement: "over", over: ["A", "B"], text: "four" },
    ]);
    for (const bad of ["Note A: x", "Note left of A,B: x", "Note over A,B,C: x", "Note over A"]) {
      expect(error(`sequenceDiagram\n  ${bad}`), bad).toBe(fillText(DIAGRAM_ERRORS.badNote, { line: 2 }));
    }
  });

  it("has loops, alternatives, options, parallels, critical regions and breaks, nested, with their sections", () => {
    const s = seq(
      lines(
        "sequenceDiagram",
        "  loop Every minute",
        "    alt is fine",
        "      A->>B: ok",
        "    else is sick",
        "      A->>B: help",
        "    else",
        "      A->>B: ?",
        "    end",
        "  end",
        "  opt Extra",
        "    par First",
        "      A->>B: 1",
        "    and Second",
        "      A->>C: 2",
        "    end",
        "  end",
        "  critical Connect",
        "    A->>D: connect",
        "  option Timeout",
        "    A->>A: log",
        "  end",
        "  break when it fails",
        "    A->>B: stop",
        "  end",
      ),
    );
    const shape = (items: SequenceItem[]): unknown[] =>
      items.map((i) =>
        i.kind === "block" ? { [i.type]: i.sections.map((sec) => [sec.label, shape(sec.items)]) } : i.kind === "message" ? i.text : i.kind,
      );
    expect(shape(s.items)).toEqual([
      { loop: [["Every minute", [{ alt: [["is fine", ["ok"]], ["is sick", ["help"]], ["", ["?"]]] }]]] },
      { opt: [["Extra", [{ par: [["First", ["1"]], ["Second", ["2"]]] }]]] },
      { critical: [["Connect", ["connect"]], ["Timeout", ["log"]]] },
      { break: [["when it fails", ["stop"]]] },
    ]);
    expect(s.messageCount).toBe(8);
  });

  it("tints a rect with a colour of the forms allowed, and with none otherwise", () => {
    const s = seq(lines("sequenceDiagram", "  rect rgb(191, 223, 255)", "    A->>B: in", "  end", "  rect url(javascript:alert(1))", "  end"));
    expect(s.items.map((i) => (i.kind === "block" ? [i.type, i.fill] : null))).toEqual([
      ["rect", "rgb(191, 223, 255)"],
      ["rect", undefined],
    ]);
  });

  it("says where a block is wrong: a section outside its block, an end too many, an end missing", () => {
    expect(error(lines("sequenceDiagram", "  loop x", "  else y", "  end"))).toBe(
      fillText(DIAGRAM_ERRORS.misplacedSection, { line: 3, word: "else", block: "alt" }),
    );
    expect(error(lines("sequenceDiagram", "  and y"))).toBe(fillText(DIAGRAM_ERRORS.misplacedSection, { line: 2, word: "and", block: "par" }));
    expect(error(lines("sequenceDiagram", "  A->>B: x", "  end"))).toBe(fillText(DIAGRAM_ERRORS.endWithoutBlock, { line: 3 }));
    expect(error(lines("sequenceDiagram", "  A->>B: x", "  loop forever", "    opt maybe", "    end", "  B->>A: y"))).toBe(
      fillText(DIAGRAM_ERRORS.unclosedBlock, { line: 3, block: "loop" }),
    );
    expect(error(lines("sequenceDiagram", "  A->>B: hi", "  this is not a statement"))).toBe(
      fillText(DIAGRAM_ERRORS.badMessage, { line: 3, text: "this is not a statement" }),
    );
  });

  it("numbers its messages with autonumber, from a start and by a step if given, until off", () => {
    const s = seq(
      lines("sequenceDiagram", "  A->>B: none", "  autonumber", "  A->>B: 1", "  A->>B: 2", "  autonumber 10 5", "  A->>B: 10", "  A->>B: 15", "  autonumber off", "  A->>B: none"),
    );
    expect(messages(s.items).map((m) => m.number)).toEqual([null, 1, 2, 10, 15, null]);
  });

  it("has a title, statements a ; may end, and boxes of participants read past", () => {
    const s = seq(lines("sequenceDiagram", "  title: Checkout", "  box Purple Us", "    participant A", "  end", "  A->>B: one; B->>A: two #59; still two"));
    expect(s.title).toBe("Checkout");
    expect(messages(s.items).map((m) => m.text)).toEqual(["one", "two ; still two"]);
    expect(seq("sequenceDiagram\n  title Plain title").title).toBe("Plain title");
  });

  it("keeps its words as written, quotes and all", () => {
    const [m] = messages(seq('sequenceDiagram\n  A->>B: say "hi" <b>now</b>').items);
    expect(m!.text).toBe('say "hi" <b>now</b>');
  });
});

describe("a diagram as text", () => {
  it("lists a flowchart's links by their nodes' words, then the nodes no link reaches", () => {
    const chart = flow(
      lines("flowchart LR", "  A[Write<br>it] -->|ready| B{Good?}", "  B <--> C", "  C --- D", "  D ~~~ E", "  F((Alone))", "  G <--- H"),
    );
    expect(flowchartLines(chart)).toEqual(["Write it → Good?: ready", "Good? ↔ C", "C — D", "G ← H", "E", "Alone"]);
  });

  it("names a subgraph a link reaches by its title", () => {
    expect(flowchartLines(flow(lines("flowchart LR", "  subgraph s [Stage]", "    a", "  end", "  x --> s")))).toEqual(["x → Stage", "a"]);
  });

  it("lists a sequence's messages in order, blocks and all", () => {
    const s = seq(lines("sequenceDiagram", "  participant A as Alice", "  A->>B: hi", "  loop", "    B-->>A: yo", "  end", "  A<<->>B", "  Note over A: not a message"));
    expect(sequenceLines(s)).toEqual(["Alice → B: hi", "B → Alice: yo", "Alice ↔ B"]);
  });
});
