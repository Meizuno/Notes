// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { plural } from "../i18n";
import { createDrawMermaid, drawMermaid, estimateWidth, type Font, type Measure } from "../mermaid";
import { DIAGRAM_ERRORS, DIAGRAM_LABELS, fillText } from "../mermaid-spec";
import { PROSE } from "../prose";

// Text measured by its length alone, so every layout here is the same on any machine.
const measure: Measure = (text: string, font: Font) => text.length * font.size * 0.6;
const draw = createDrawMermaid({ measure });

/** Draw a block, then parse the HTML back into a DOM to ask questions of it. */
function dom(source: string, render = draw): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = render(source);
  return host;
}

const lines = (...rows: string[]) => rows.join("\n");
/** Elements of a tag carrying a PROSE entry's first class. */
const withClass = (root: ParentNode, tag: string, classes: string) =>
  Array.from(root.querySelectorAll(`${tag}[class~="${classes.split(" ")[0]}"]`));
/** Elements of a tag with exactly these classes. */
const withClasses = (root: ParentNode, tag: string, ...classes: string[]) =>
  Array.from(root.querySelectorAll(tag)).filter((el) => el.getAttribute("class") === classes.join(" "));
/** A node's or a participant's box: the tint and the border. */
const boxes = (root: ParentNode) => withClasses(root, "rect", PROSE.diagramNodeFill, PROSE.diagramNodeBorder);
/** A flowchart's node groups: canvas → the shapes' group → one translated group a node. */
const nodeGroups = (svg: Element) => Array.from(svg.querySelectorAll(":scope > g > g > g[transform]"));
/** The drawn lines: links of a flowchart, messages of a sequence. */
const drawnLines = (svg: Element) => Array.from(svg.querySelectorAll('g[fill="none"] > path'));
/** Each text's words, its wrapped lines joined again. */
const texts = (root: ParentNode) =>
  Array.from(root.querySelectorAll("text")).map((t) =>
    Array.from(t.querySelectorAll("tspan"))
      .map((s) => s.textContent)
      .join(" "),
  );

const FLOW = lines("flowchart TD", "  A[Start] --> B{Is it?}", "  B -->|Yes| C[OK]", "  B -.->|No| A");

describe("a flowchart, drawn", () => {
  it("is a figure holding a picture at its natural size, which only ever scales down", () => {
    const host = dom(FLOW);
    const figure = host.querySelector("figure")!;
    // In a chart's box, exactly.
    expect(figure.className).toBe(PROSE.chart);
    const svg = figure.querySelector(`div.${PROSE.chartScroll} > svg`)!;
    const [x, y, w, h] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    expect([x, y]).toEqual([0, 0]);
    expect(svg.getAttribute("width")).toBe(String(w));
    expect(svg.getAttribute("height")).toBe(String(h));
    expect(svg.getAttribute("class")).toBe(PROSE.diagramSvg);
    expect(PROSE.diagramSvg).toContain("max-w-full");
    // A floor under which it scrolls instead, from its own width only.
    expect(svg.getAttribute("style")).toBe(`min-width:${Math.round(w! * 0.65)}px`);
  });

  it("draws a node per node, a line per link, and each label as text", () => {
    const svg = dom(FLOW).querySelector("svg")!;
    expect(nodeGroups(svg)).toHaveLength(3);
    expect(drawnLines(svg)).toHaveLength(3);
    expect(texts(svg)).toEqual(expect.arrayContaining(["Start", "Is it?", "OK", "Yes", "No"]));
    // A dotted link is dashed; the others are not.
    expect(drawnLines(svg).map((p) => p.getAttribute("stroke-dasharray"))).toEqual([null, null, "4 4"]);
    // Labels sit on a patch of the card's colour.
    expect(withClass(svg, "rect", PROSE.diagramLabelBg)).toHaveLength(2);
  });

  it("is an image to a screen reader, named by what it holds", () => {
    const svg = dom(FLOW).querySelector("svg")!;
    const name = fillText(DIAGRAM_LABELS.flowchart, {
      nodes: plural(DIAGRAM_LABELS.nodes, 3),
      links: plural(DIAGRAM_LABELS.links, 3),
    });
    expect(name).toBe("Flowchart: 3 nodes, 3 links");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe(name);
    expect(svg.firstElementChild!.tagName.toLowerCase()).toBe("title");
    expect(svg.firstElementChild!.textContent).toBe(name);
    const titled = dom(lines("---", "title: Flow", "---", "flowchart LR", "  A --> B"));
    expect(titled.querySelector("figcaption")!.textContent).toBe("Flow");
    expect(titled.querySelector("svg")!.getAttribute("aria-label")).toBe("Flow: Flowchart: 2 nodes, 1 link");
  });

  it("draws every shape", () => {
    const expected: [string, string][] = [
      ["a[x]", "rect"],
      ["a(x)", "rect"],
      ["a([x])", "rect"],
      ["a[[x]]", "rect,path"],
      ["a[(x)]", "path,path"],
      ["a((x))", "circle"],
      ["a(((x)))", "circle,circle"],
      ["a>x]", "polygon"],
      ["a{x}", "polygon"],
      ["a{{x}}", "polygon"],
      ["a[/x/]", "polygon"],
      ["a[\\x\\]", "polygon"],
      ["a[/x\\]", "polygon"],
      ["a[\\x/]", "polygon"],
    ];
    for (const [source, tags] of expected) {
      const [group] = nodeGroups(dom(`flowchart TD\n  ${source}`).querySelector("svg")!);
      const drawn = Array.from(group!.children)
        .filter((c) => c.tagName !== "text")
        .map((c) => c.tagName);
      expect([source, drawn.join(",")]).toEqual([source, tags]);
    }
    // The rounded shapes are told apart by their corners.
    const rx = (source: string) => Number(nodeGroups(dom(`flowchart TD\n  ${source}`).querySelector("svg")!)[0]!.firstElementChild!.getAttribute("rx"));
    expect(rx("a[x]")).toBeLessThan(rx("a(x)"));
    expect(rx("a(x)")).toBeLessThan(rx("a([x])"));
  });

  it("takes its corners from the theme: a rectangle the chip's, a rounded box the card's, a subgraph the box's", () => {
    const rx = (root: ParentNode) => Array.from(root.querySelectorAll("rect")).map((r) => Number(r.getAttribute("rx")));
    const themed = createDrawMermaid({ measure, corners: { chip: 3, box: 5, card: 9 } });
    const svg = dom(lines("flowchart LR", "  subgraph s [S]", "    a[rect] --> b(round)", "  end"), themed).querySelector("svg")!;
    expect(rx(svg)).toEqual([5, 3, 9]);
    // Read off the page — main.css's --radius-* — when not given.
    const root = document.documentElement.style;
    root.setProperty("font-size", "16px");
    root.setProperty("--radius-chip", "0.25rem");
    try {
      const [node] = nodeGroups(dom("flowchart LR\n  a[rect]").querySelector("svg")!);
      expect(node!.querySelector("rect")!.getAttribute("rx")).toBe("4");
    } finally {
      root.removeProperty("--radius-chip");
      root.removeProperty("font-size");
    }
  });

  it("gives each node a box its text fits in, wrapping long labels and breaking at <br>", () => {
    const long = "A long label that keeps going well past the width a node is allowed to have";
    const svg = dom(`flowchart TD\n  a["${long}"] --> b["one<br>two"]`).querySelector("svg")!;
    const [a, b] = nodeGroups(svg);
    const spans = (g: Element) => Array.from(g.querySelectorAll("tspan")).map((t) => t.textContent!);
    expect(spans(a!).length).toBeGreaterThan(1);
    expect(spans(a!).join(" ")).toBe(long);
    expect(spans(b!)).toEqual(["one", "two"]);
    const font = { size: 14, weight: 500 };
    for (const g of [a!, b!]) {
      const width = Number(g.querySelector("rect")!.getAttribute("width"));
      for (const line of spans(g)) expect(measure(line, font)).toBeLessThanOrEqual(width - 2 * 14);
      expect(Math.max(...spans(g).map((l) => measure(l, font)))).toBeLessThanOrEqual(200);
    }
  });

  it("marks every kind of link end with a marker of its own picture", () => {
    const svg = dom(lines("flowchart LR", "  A --> B", "  B --o C", "  C --x D", "  D <--> E", "  E --- F")).querySelector("svg")!;
    const ids = Array.from(svg.querySelectorAll("defs > marker")).map((m) => m.id);
    expect(ids.map((id) => id.replace(/^kb-mmd-\d+-/, ""))).toEqual(["arrow", "circle", "cross"]);
    const ends = drawnLines(svg).map((p) => [p.getAttribute("marker-start"), p.getAttribute("marker-end")]);
    const url = (kind: string) => `url(#${ids.find((id) => id.endsWith(kind))})`;
    expect(ends).toEqual([
      [null, url("arrow")],
      [null, url("circle")],
      [null, url("cross")],
      [url("arrow"), url("arrow")],
      [null, null],
    ]);
    // Thick links are thicker.
    const thick = drawnLines(dom("flowchart LR\n  A ==> B").querySelector("svg")!)[0]!;
    expect(Number(thick.getAttribute("stroke-width"))).toBeGreaterThan(2);
  });

  it("numbers the markers of each picture apart, so two on a page never share an id", () => {
    const host = document.createElement("div");
    host.innerHTML = draw(FLOW) + draw(FLOW) + draw("sequenceDiagram\n  A->>B: hi\n  A-xB: no");
    const ids = Array.from(host.querySelectorAll("marker")).map((m) => m.id);
    expect(ids.length).toBe(4);
    expect(new Set(ids).size).toBe(ids.length);
    // Every reference points at a marker in its own picture.
    for (const svg of Array.from(host.querySelectorAll("svg"))) {
      for (const el of Array.from(svg.querySelectorAll("[marker-end], [marker-start]"))) {
        for (const ref of [el.getAttribute("marker-start"), el.getAttribute("marker-end")]) {
          if (ref) expect(svg.querySelector(`marker${ref.slice(4, -1)}`)).not.toBeNull();
        }
      }
    }
  });

  it("draws subgraphs as labelled boxes around their nodes, nested ones inside", () => {
    const svg = dom(
      lines("flowchart LR", "  subgraph outer [The outside]", "    A --> B", "    subgraph inner [Inside]", "      C", "    end", "  end", "  B --> C"),
    ).querySelector("svg")!;
    const groups = withClass(svg, "rect", PROSE.diagramGroupFill);
    expect(groups).toHaveLength(2);
    // Titled in a table header's label style.
    expect(texts(svg)).toEqual(expect.arrayContaining(["THE OUTSIDE", "INSIDE"]));
    const box = (r: Element) => ["x", "y", "width", "height"].map((k) => Number(r.getAttribute(k)));
    const [ox, oy, ow, oh] = box(groups[0]!);
    const [ix, iy, iw, ih] = box(groups[1]!);
    expect(ix).toBeGreaterThan(ox!);
    expect(iy).toBeGreaterThan(oy!);
    expect(ix! + iw!).toBeLessThan(ox! + ow!);
    expect(iy! + ih!).toBeLessThan(oy! + oh!);
  });

  it("draws a link to a subgraph to the subgraph's edge", () => {
    const svg = dom(lines("flowchart LR", "  subgraph S [Stage]", "    A --> B", "  end", "  X --> S")).querySelector("svg")!;
    const [stage] = withClass(svg, "rect", PROSE.diagramGroupFill);
    const left = Number(stage!.getAttribute("x"));
    const link = drawnLines(svg).at(-1)!;
    const end = /L([\d.-]+),([\d.-]+)$/.exec(link.getAttribute("d")!)!;
    // The line stops short of the edge by its arrowhead.
    expect(left - Number(end[1])).toBeGreaterThan(0);
    expect(left - Number(end[1])).toBeLessThan(10);
  });

  it("draws a link back to its own node as a loop", () => {
    const svg = dom("flowchart TD\n  A -->|again| A").querySelector("svg")!;
    const [loop] = drawnLines(svg);
    expect(loop!.getAttribute("d")).toMatch(/^M[\d.,-]+C/);
    expect(loop!.getAttribute("marker-end")).toMatch(/^url\(#kb-mmd-\d+-arrow\)$/);
    expect(texts(svg)).toContain("again");
  });

  it("paints a node from its styles as attributes, in place of the theme's classes", () => {
    const svg = dom(
      lines(
        "flowchart LR",
        "  A:::warn --> B",
        "  classDef warn fill:#fde68a,stroke:#d97706,color:#78350f,stroke-width:3px,stroke-dasharray:4 2",
        "  style B fill:url(javascript:alert(1)),stroke:expression(alert(1)),color:red",
      ),
    ).querySelector("svg")!;
    const [a, b] = nodeGroups(svg);
    const shape = a!.firstElementChild!;
    expect(shape.getAttribute("fill")).toBe("#fde68a");
    expect(shape.getAttribute("stroke")).toBe("#d97706");
    expect(shape.getAttribute("stroke-width")).toBe("3");
    expect(shape.getAttribute("stroke-dasharray")).toBe("4 2");
    expect(shape.getAttribute("class")).toBeNull();
    expect(a!.querySelector("text")!.getAttribute("fill")).toBe("#78350f");
    // B keeps the theme's fill and border; only its valid colour is taken.
    const other = b!.firstElementChild!;
    expect(other.getAttribute("class")).toBe(`${PROSE.diagramNodeFill} ${PROSE.diagramNodeBorder}`);
    expect(other.getAttribute("fill")).toBeNull();
    expect(b!.querySelector("text")!.getAttribute("fill")).toBe("red");
    expect(svg.outerHTML).not.toMatch(/javascript|expression|style="[^"]*(fill|stroke)/);
  });

  it("lists its links, one click away, in the order they were written", () => {
    const details = dom(FLOW).querySelector(`details.${PROSE.chartData.split(" ")[0]}`)!;
    expect(details.hasAttribute("open")).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe(fillText(DIAGRAM_LABELS.textVersion));
    expect(Array.from(details.querySelectorAll("ul > li")).map((li) => li.textContent)).toEqual([
      "Start → Is it?",
      "Is it? → OK: Yes",
      "Is it? → Start: No",
    ]);
  });
});

describe("a sequence diagram, drawn", () => {
  const SEQ = lines(
    "sequenceDiagram",
    "  title Greeting",
    "  autonumber",
    "  participant A as Alice",
    "  actor B as Bob",
    "  A->>+B: Hello",
    "  B-->>-A: Hi",
    "  A-)B: Async",
    "  A-xB: Lost",
    "  A->>A: Think",
    "  Note over A,B: Both",
    "  Note left of A: Left",
  );

  it("draws each participant's box at the top and the foot of its lifeline", () => {
    const svg = dom(lines("sequenceDiagram", "  A->>B: hi", "  B->>C: yo")).querySelector("svg")!;
    expect(boxes(svg)).toHaveLength(6);
    expect(texts(svg).filter((t) => ["A", "B", "C"].includes(t!))).toHaveLength(6);
    expect(Array.from(svg.querySelectorAll(`g[class~="${PROSE.diagramLifeline}"] > line`))).toHaveLength(3);
  });

  it("draws an actor as a figure", () => {
    const svg = dom(SEQ).querySelector("svg")!;
    // Alice's two boxes; Bob is a figure — a head and a body — twice.
    expect(boxes(svg)).toHaveLength(2);
    expect(withClass(svg, "circle", PROSE.diagramNodeFill)).toHaveLength(2);
  });

  it("draws a line per message, heads by kind, dotted where asked, and its text above it", () => {
    const svg = dom(SEQ).querySelector("svg")!;
    const paths = drawnLines(svg);
    expect(paths).toHaveLength(5);
    const head = (p: Element) => p.getAttribute("marker-end")?.replace(/^url\(#kb-mmd-\d+-(\w+)\)$/, "$1") ?? null;
    expect(paths.map(head)).toEqual(["arrow", "arrow", "open", "cross", "arrow"]);
    expect(paths.map((p) => p.getAttribute("stroke-dasharray"))).toEqual([null, "4 4", null, null, null]);
    // A message to oneself loops out and back.
    expect(paths[4]!.getAttribute("d")).toMatch(/V/);
    expect(texts(svg)).toEqual(expect.arrayContaining(["Hello", "Hi", "Async", "Lost", "Think", "Both", "Left"]));
  });

  it("numbers its messages with autonumber", () => {
    const svg = dom(SEQ).querySelector("svg")!;
    expect(withClass(svg, "circle", PROSE.diagramNumber)).toHaveLength(5);
    expect(withClass(svg, "text", PROSE.diagramNumberText).map((t) => t.textContent)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("draws an activation bar from + to -, and from activate to deactivate", () => {
    const one = dom(SEQ).querySelector("svg")!;
    expect(withClass(one, "rect", PROSE.diagramBarFill)).toHaveLength(1);
    const nested = dom(lines("sequenceDiagram", "  A->>+B: a", "  A->>+B: b", "  B-->>-A: c", "  activate A", "  B-->>-A: d", "  deactivate A"));
    const bars = withClass(nested.querySelector("svg")!, "rect", PROSE.diagramBarFill);
    expect(bars).toHaveLength(3);
    // The inner bar stands a little to the right of the outer one.
    const x = (r: Element) => Number(r.getAttribute("x"));
    expect(x(bars[1]!)).toBeGreaterThan(x(bars[0]!));
  });

  it("draws notes as the app's notices: the tint, no border", () => {
    const svg = dom(SEQ).querySelector("svg")!;
    expect(withClasses(svg, "rect", PROSE.diagramNodeFill)).toHaveLength(2);
  });

  it("frames its blocks, each section parted by a dashed line, and tints a rect", () => {
    const svg = dom(
      lines(
        "sequenceDiagram",
        "  loop Every minute",
        "    alt good",
        "      A->>B: ok",
        "    else bad",
        "      A->>B: help",
        "    end",
        "  end",
        "  rect rgb(200, 220, 255)",
        "    par one",
        "      A->>B: 1",
        "    and two",
        "      A->>C: 2",
        "    end",
        "  end",
      ),
    ).querySelector("svg")!;
    // Keywords in a table header's label style, each on a chip; conditions as they were written.
    expect(texts(svg)).toEqual(expect.arrayContaining(["LOOP", "Every minute", "ALT", "good", "ELSE", "bad", "PAR", "one", "AND", "two"]));
    expect(withClass(svg, "rect", PROSE.diagramKeywordFill)).toHaveLength(5);
    const dashed = Array.from(svg.querySelectorAll("line[stroke-dasharray]"));
    expect(dashed).toHaveLength(2);
    const tint = svg.querySelector('rect[fill="rgb(200, 220, 255)"]')!;
    expect(tint.getAttribute("class")).toBe(PROSE.diagramTint);
    // The frames nest: the alt inside the loop.
    const frames = withClasses(svg, "rect", PROSE.diagramGroupFill, PROSE.diagramGroupBorder);
    expect(frames).toHaveLength(3);
    const box = (r: Element) => ["x", "y", "width", "height"].map((k) => Number(r.getAttribute(k)));
    const [lx, ly, lw, lh] = box(frames[0]!);
    const [ax, ay, aw, ah] = box(frames[1]!);
    expect(ax).toBeGreaterThan(lx!);
    expect(ay).toBeGreaterThan(ly!);
    expect(ax! + aw!).toBeLessThan(lx! + lw!);
    expect(ay! + ah!).toBeLessThan(ly! + lh!);
  });

  it("spaces its lifelines so a message's text fits between them", () => {
    const text = "A message of some length here";
    const svg = dom(`sequenceDiagram\n  A->>B: ${text}`).querySelector("svg")!;
    const xs = Array.from(svg.querySelectorAll(`g[class~="${PROSE.diagramLifeline}"] > line`)).map((l) => Number(l.getAttribute("x1")));
    expect(xs[1]! - xs[0]!).toBeGreaterThanOrEqual(measure(text, { size: 13, weight: 400 }));
  });

  it("is an image to a screen reader, its title above it, its messages listed in order", () => {
    const host = dom(SEQ);
    expect(host.querySelector("figcaption")!.textContent).toBe("Greeting");
    const name = `Greeting: ${fillText(DIAGRAM_LABELS.sequence, {
      participants: "Alice and Bob",
      messages: plural(DIAGRAM_LABELS.messages, 5),
    })}`;
    expect(name).toBe("Greeting: Sequence diagram between Alice and Bob, 5 messages");
    expect(host.querySelector("svg")!.getAttribute("aria-label")).toBe(name);
    expect(Array.from(host.querySelectorAll("details ol > li")).map((li) => li.textContent)).toEqual([
      "Alice → Bob: Hello",
      "Bob → Alice: Hi",
      "Alice → Bob: Async",
      "Alice → Bob: Lost",
      "Alice → Alice: Think",
    ]);
  });
});

describe("the note's words in a diagram", () => {
  const EVIL = "<img src=x onerror=alert(1)>";

  it("are text, never markup — in nodes, links, subgraphs, participants, messages, notes and blocks", () => {
    const sources = [
      lines("---", `title: ${EVIL}`, "---", "flowchart LR", `  A["${EVIL}"] -->|"${EVIL}"| B`, `  subgraph s ["${EVIL}"]`, "    B", "  end"),
      lines("sequenceDiagram", `  title ${EVIL}`, `  participant A as ${EVIL}`, `  A->>B: ${EVIL}`, `  Note over A: ${EVIL}`, `  loop ${EVIL}`, "    B->>A: x", "  end"),
    ];
    for (const source of sources) {
      const host = dom(source);
      expect(host.querySelector("img, script, foreignObject")).toBeNull();
      for (const el of Array.from(host.querySelectorAll("*"))) {
        for (const attr of Array.from(el.attributes)) expect(attr.name.startsWith("on")).toBe(false);
      }
      expect(texts(host.querySelector("svg")!).filter((t) => t.toLowerCase() === EVIL).length).toBeGreaterThanOrEqual(3);
      expect(host.querySelector("figcaption")!.textContent).toBe(EVIL);
      expect(host.querySelector("svg")!.getAttribute("aria-label")).toContain(EVIL);
      expect(host.querySelector("details")!.textContent).toContain(EVIL);
    }
  });

  it("are text in the error box too", () => {
    const source = `flowchart TD\n  ${EVIL}`;
    const host = dom(source);
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("pre code")!.textContent).toBe(source);
  });
});

describe("a block that is not a diagram drawn here", () => {
  it("says what is wrong, by its line, over its source as code", () => {
    const source = lines("flowchart TD", "  A[Start] --> B", "  B --> C(Not closed");
    const box = dom(source).firstElementChild!;
    expect(box.className).toBe(PROSE.chartError);
    expect(box.textContent).toContain(fillText(DIAGRAM_ERRORS.heading));
    expect(box.textContent).toContain(fillText(DIAGRAM_ERRORS.unclosedText, { line: 3, id: "C", close: ")" }));
    expect(box.querySelector("pre code")!.textContent).toBe(source);
    expect(box.querySelector("figure, svg[role=img]")).toBeNull();
  });

  it("says a type is not supported yet in a box that is not an error, naming the ones that are", () => {
    const source = 'pie title Pets\n  "Dogs" : 386';
    const box = dom(source).firstElementChild!;
    expect(box.className).toBe(PROSE.diagramInfo);
    expect(box.textContent).toContain(fillText(DIAGRAM_LABELS.unsupportedHeading));
    expect(box.textContent).toContain(
      fillText(DIAGRAM_LABELS.unsupportedText, { type: "pie", types: "flowchart, graph and sequenceDiagram" }),
    );
    expect(box.querySelector("pre code")!.textContent).toBe(source);
  });

  it("says there is nothing to draw when there is not", () => {
    for (const source of ["flowchart TD", "sequenceDiagram\n  title Only a title"]) {
      expect(dom(source).textContent).toContain(fillText(DIAGRAM_ERRORS.empty));
    }
  });

  it("never takes the note down with it: a failure while drawing is a box too", () => {
    const failing = createDrawMermaid({
      measure: () => {
        throw new Error("no fonts");
      },
    });
    const box = dom("flowchart TD\n  A --> B", failing).firstElementChild!;
    expect(box.className).toBe(PROSE.chartError);
    expect(box.textContent).toContain(fillText(DIAGRAM_ERRORS.drawFailed));
  });
});

describe("measuring text", () => {
  it("estimates by character where there is no canvas, wide letters wider", () => {
    const font = { size: 14, weight: 400 };
    expect(estimateWidth("", font)).toBe(0);
    expect(estimateWidth("WWW", font)).toBeGreaterThan(estimateWidth("iii", font));
    expect(estimateWidth("abc", { size: 28, weight: 400 })).toBeCloseTo(2 * estimateWidth("abc", font));
  });

  it("draws with the page's own renderer where there is no canvas, as in these tests", () => {
    expect(dom(FLOW, drawMermaid).querySelector("figure svg[role=img]")).not.toBeNull();
  });
});
