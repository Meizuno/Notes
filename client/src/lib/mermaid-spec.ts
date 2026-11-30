// A diagram in a note: a fenced block whose info string's first word is
// `mermaid`, read here into what lib/mermaid.ts draws.
//
//   ```mermaid
//   flowchart LR
//     A[Write] --> B{Good?}
//     B -->|yes| C([Publish])
//     B -.->|no| A
//   ```
//
// The syntax is Mermaid's, for the two kinds of diagram drawn here: the
// flowchart (`flowchart` or `graph`) and the sequence diagram
// (`sequenceDiagram`). It is our own reading of that syntax, not the mermaid
// library: a note is somebody's text, and this reader only ever produces
// data — words, ids and validated colours — for the renderer to place as text
// and attributes. A block that starts with another of Mermaid's types is
// "not supported yet", which the renderer says in a box of its own.
//
// The server reads the same blocks for crawlers (server/notes/shared/
// diagrams.py): the nodes and links of a flowchart and the messages of a
// sequence, by the same rules. Change the two together.
//
// Nothing here touches the DOM or dagre, so it is quick to test — and it
// ships in the diagram's own chunk, which a note without one never loads.

import { t } from "./i18n";

/**
 * The first words a drawn diagram starts with. The server keeps the same
 * list (shared/diagrams.py MERMAID_KEYWORDS), and a test there holds the two
 * — and the writing guide — in step.
 */
export const MERMAID_KEYWORDS = ["flowchart", "graph", "sequenceDiagram"] as const;

// Mermaid's other diagram types. A block that starts with one of these is a
// diagram this app does not draw yet, said as such; any other first word is
// a mistake, said as an error.
const OTHER_TYPES = [
  "classDiagram",
  "classDiagram-v2",
  "stateDiagram",
  "stateDiagram-v2",
  "erDiagram",
  "gantt",
  "pie",
  "journey",
  "gitGraph",
  "mindmap",
  "timeline",
  "quadrantChart",
  "requirementDiagram",
  "sankey",
  "sankey-beta",
  "xychart",
  "xychart-beta",
  "block",
  "block-beta",
  "packet",
  "packet-beta",
  "architecture",
  "architecture-beta",
  "kanban",
  "radar",
  "radar-beta",
  "treemap",
  "treemap-beta",
  "zenuml",
  "C4Context",
  "C4Container",
  "C4Component",
  "C4Dynamic",
  "C4Deployment",
  "info",
];

// The most a diagram may hold. Past this the layout takes long enough to
// stall the page, and a picture that big is not one anybody reads.
export const MAX_NODES = 300;
export const MAX_LINKS = 600;
export const MAX_MESSAGES = 400;

/**
 * What a reader is told when a block cannot be drawn: keys of the
 * interface's catalogues (locales/*.ts, `diagram.errors`), so a diagram
 * speaks the language the page is read in. `{name}` marks a value filled in.
 */
const ERROR_KEYS = [
  "heading",
  "empty",
  "unknownType",
  "frontMatter",
  "badDirection",
  "unexpected",
  "unexpectedBracket",
  "missingNode",
  "unclosedText",
  "unknownShape",
  "unclosedQuote",
  "unclosedLabel",
  "unclosedLink",
  "endWithoutSubgraph",
  "unclosedSubgraph",
  "badStatement",
  "badMessage",
  "badNote",
  "endWithoutBlock",
  "unclosedBlock",
  "misplacedSection",
  "notActive",
  "tooManyNodes",
  "tooManyLinks",
  "tooManyMessages",
  "drawFailed",
] as const;
export const DIAGRAM_ERRORS = Object.fromEntries(ERROR_KEYS.map((k) => [k, `diagram.errors.${k}`])) as {
  readonly [K in (typeof ERROR_KEYS)[number]]: string;
};

export const DIAGRAM_LABELS = {
  unsupportedHeading: "diagram.unsupported.heading",
  unsupportedText: "diagram.unsupported.text",
  flowchart: "diagram.summary.flowchart",
  sequence: "diagram.summary.sequence",
  nodes: "diagram.nodes",
  links: "diagram.links",
  messages: "diagram.messages",
  textVersion: "diagram.textVersion",
} as const;

/** A catalogue text in the page's language, its `{name}` placeholders filled. */
export function fillText(key: string, values: Record<string, string | number> = {}): string {
  return t(key, values);
}

// ── What a diagram is ───────────────────────────────────────────────────────

/**
 * The SVG presentation attributes a note may set on a node, a subgraph or a
 * sequence's rect, each already validated: a colour is a hex, an rgb()/hsl()
 * of numbers or a CSS colour name; a width is a number; a dash array is
 * numbers. Nothing else a note writes ever reaches an attribute.
 */
export interface Paint {
  fill?: string;
  stroke?: string;
  /** The text's colour: the `fill` of a node's text. */
  color?: string;
  strokeWidth?: number;
  strokeDasharray?: string;
}

export type Direction = "TB" | "BT" | "LR" | "RL";

export type Shape =
  | "rect"
  | "round"
  | "stadium"
  | "subroutine"
  | "cylinder"
  | "circle"
  | "doublecircle"
  | "asymmetric"
  | "rhombus"
  | "hexagon"
  | "parallelogram"
  | "parallelogramAlt"
  | "trapezoid"
  | "trapezoidAlt";

export interface FlowNode {
  id: string;
  /** The words drawn in it, as written: `<br>` breaks the line. */
  text: string;
  shape: Shape;
  paint: Paint;
  /** The subgraph it sits in, by id; null at the top. */
  parent: string | null;
}

export type LinkLine = "solid" | "dotted" | "thick" | "invisible";
export type LinkEnd = "none" | "arrow" | "circle" | "cross";

export interface FlowLink {
  from: string;
  to: string;
  text: string;
  line: LinkLine;
  start: LinkEnd;
  end: LinkEnd;
  /** 1 for `-->`, 2 for `--->` and so on: how many ranks the link spans at least. */
  length: number;
}

export interface Subgraph {
  id: string;
  title: string;
  parent: string | null;
  paint: Paint;
}

export interface Flowchart {
  kind: "flowchart";
  title: string;
  direction: Direction;
  nodes: FlowNode[];
  links: FlowLink[];
  /** Outer ones before the ones inside them. */
  subgraphs: Subgraph[];
}

export interface Participant {
  id: string;
  label: string;
  actor: boolean;
}

export type MessageHead = "none" | "arrow" | "cross" | "open";

export interface Message {
  kind: "message";
  from: string;
  to: string;
  text: string;
  dotted: boolean;
  head: MessageHead;
  /** `<<->>`: a head at both ends. */
  both: boolean;
  /** Its number when `autonumber` is on, else null. */
  number: number | null;
  /** `+` before the receiver: it is activated by this message. */
  activate: boolean;
  /** `-` before the receiver: the sender is deactivated by this message. */
  deactivate: boolean;
}

export interface SequenceNote {
  kind: "note";
  placement: "left" | "right" | "over";
  /** One participant, or two for a note over both. */
  over: string[];
  text: string;
}

export interface Activation {
  kind: "activate" | "deactivate";
  participant: string;
}

export const BLOCK_TYPES = ["loop", "alt", "opt", "par", "critical", "break", "rect"] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

export interface Block {
  kind: "block";
  type: BlockType;
  /** The first section is the block's own; `else`, `and` and `option` start the next. */
  sections: { label: string; items: SequenceItem[] }[];
  /** A rect's colour, validated; absent when it gave none that is valid. */
  fill?: string;
}

export type SequenceItem = Message | SequenceNote | Activation | Block;

export interface Sequence {
  kind: "sequence";
  title: string;
  participants: Participant[];
  items: SequenceItem[];
  messageCount: number;
}

export type Diagram = Flowchart | Sequence;

export type ParsedDiagram =
  | { ok: true; diagram: Diagram }
  | { ok: false; unsupported: false; error: string }
  | { ok: false; unsupported: true; type: string };

/** A mistake in the block, said in the reader's language. Caught at the top. */
class DiagramError extends Error {}

const fail = (key: string, values: Record<string, string | number> = {}): never => {
  throw new DiagramError(fillText(key, values));
};

// ── Words ───────────────────────────────────────────────────────────────────

/** `<br>`, `<br/>` and `<br />`: a line break in a label, as Mermaid has it. */
export const LINE_BREAK = /<br\s*\/?>/gi;

// A ; ends a statement — but not the one that ends an entity code, `#59;`.
const STATEMENT_END = /(?<!#[0-9a-z]+);/i;

// Mermaid's entity codes, which let a label hold what its syntax would
// otherwise read: `#quot;`, `#59;` (a semicolon), `#9829;`.
const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  amp: "&",
  lt: "<",
  gt: ">",
  nbsp: " ",
  semi: ";",
  colon: ":",
  num: "#",
  apos: "'",
  lpar: "(",
  rpar: ")",
  lsqb: "[",
  rsqb: "]",
  lcub: "{",
  rcub: "}",
  vert: "|",
};

/** A label as a reader sees it: entity codes decoded. Still text: it is only ever placed as textContent. */
export function decodeEntities(text: string): string {
  return text.replace(/#(\d{1,7}|[a-z]+);/gi, (whole, code: string) => {
    if (/^\d/.test(code)) {
      const n = Number(code);
      return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : whole;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Quoted text without its quotes, a "`markdown string`" without its backticks, and entities decoded. */
function cleanText(raw: string): string {
  let text = raw.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  if (text.length >= 2 && text.startsWith("`") && text.endsWith("`")) text = text.slice(1, -1);
  return decodeEntities(text.trim());
}

/** A sequence diagram's words: there quotes are text, not syntax. */
const seqText = (raw: string) => decodeEntities(raw.trim());

/** A label on one line, for a list or a summary: its line breaks as spaces. */
export function plainLabel(text: string): string {
  return text.replace(LINE_BREAK, " ").replace(/\s+/g, " ").trim();
}

// ── Paint ───────────────────────────────────────────────────────────────────

// The CSS colour keywords (CSS Color 4), plus transparent.
const NAMED_COLOURS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown " +
    "burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan " +
    "darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred " +
    "darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink " +
    "deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold " +
    "goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush " +
    "lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey " +
    "lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow " +
    "lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen " +
    "mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin " +
    "navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise " +
    "palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue " +
    "saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow " +
    "springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen " +
    "transparent"
  ).split(" "),
);

const NUM = String.raw`(?:\d+(?:\.\d+)?|\.\d+)`;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
// rgb()/rgba()/hsl()/hsla() of plain numbers, comma- or space-separated, a
// percentage or a hue's deg where CSS takes one, an alpha after a comma or a
// slash. No calc(), no var(), no nesting: nothing but numbers inside.
const COLOUR_FUNCTION = new RegExp(
  String.raw`^(?:rgba?|hsla?)\(\s*-?${NUM}(?:%|deg)?` +
    String.raw`(?:(?:\s*,\s*|\s+)-?${NUM}%?){2}` +
    String.raw`(?:\s*[,/]\s*${NUM}%?)?\s*\)$`,
  "i",
);
const WIDTH = new RegExp(String.raw`^(${NUM})(?:px)?$`, "i");
const DASHES = new RegExp(String.raw`^${NUM}(?:px)?(?:(?:\s*,\s*|\s+)${NUM}(?:px)?)*$`, "i");

/** A colour a note gave, if it is one of the forms allowed — lower case, its spaces made single. Else null. */
export function safeColour(value: string): string | null {
  const v = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (HEX.test(v) || COLOUR_FUNCTION.test(v) || NAMED_COLOURS.has(v)) return v;
  return null;
}

/**
 * `fill:#f9f,stroke:#333,stroke-width:2px` read into paint: only the five
 * properties allowed, each only with a value of the form allowed. Anything
 * else is left out without a word — a note's style is a wish, not a contract.
 */
export function parsePaint(text: string): Paint {
  const paint: Paint = {};
  for (const part of splitOutside(text, ",")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const value = part
      .slice(colon + 1)
      .replace(/!important\s*$/i, "")
      .trim();
    if (key === "fill" || key === "stroke" || key === "color") {
      const colour = value.toLowerCase() === "none" && key !== "color" ? "none" : safeColour(value);
      if (colour) paint[key] = colour;
    } else if (key === "stroke-width") {
      const m = WIDTH.exec(value);
      const n = m ? Number(m[1]) : NaN;
      if (n >= 0 && n <= 20) paint.strokeWidth = n;
    } else if (key === "stroke-dasharray") {
      if (!DASHES.test(value)) continue;
      const numbers = value.split(/[\s,]+/).map((n) => Number(n.replace(/px$/i, "")));
      if (numbers.length <= 8 && numbers.every((n) => n <= 100)) paint.strokeDasharray = numbers.join(" ");
    }
  }
  return paint;
}

/** Split on a separator, but not inside parentheses: `rgb(1,2,3)` is one value. */
function splitOutside(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === separator && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

// ── The block ───────────────────────────────────────────────────────────────

interface Line {
  text: string;
  /** 1-based, in the block. */
  number: number;
}

const isSkipped = (text: string) => !text.trim() || text.trim().startsWith("%%");

/**
 * Read a mermaid block's source. Never throws: a block that is not a diagram
 * says why, by its line, and one of Mermaid's other types says it is not
 * drawn yet.
 */
export function parseDiagram(source: string): ParsedDiagram {
  try {
    return readDiagram(source);
  } catch (e) {
    if (e instanceof DiagramError) return { ok: false, unsupported: false, error: e.message };
    throw e;
  }
}

function readDiagram(source: string): ParsedDiagram {
  const lines: Line[] = source.split(/\r?\n/).map((text, i) => ({ text, number: i + 1 }));
  let at = 0;
  const skip = () => {
    while (at < lines.length && isSkipped(lines[at]!.text)) at++;
  };

  // YAML front matter, as Mermaid takes it: only its title is read.
  let title = "";
  skip();
  if (at < lines.length && lines[at]!.text.trim() === "---") {
    const open = lines[at]!.number;
    let end = at + 1;
    while (end < lines.length && lines[end]!.text.trim() !== "---") end++;
    if (end >= lines.length) fail(DIAGRAM_ERRORS.frontMatter, { line: open });
    for (const line of lines.slice(at + 1, end)) {
      const m = /^\s*title\s*:\s*(.*)$/i.exec(line.text);
      if (m) title = cleanText(m[1]!.replace(/^'(.*)'$/, "$1"));
    }
    at = end + 1;
    skip();
  }
  if (at >= lines.length) fail(DIAGRAM_ERRORS.empty);

  const header = lines[at]!;
  const word = /^\s*([^\s;]+)/.exec(header.text)?.[1] ?? "";
  const keyword = word.toLowerCase();
  if (keyword === "flowchart" || keyword === "graph") {
    return { ok: true, diagram: readFlowchart(header, lines.slice(at + 1), title, word.length) };
  }
  if (keyword === "sequencediagram") {
    return { ok: true, diagram: readSequence(header, lines.slice(at + 1), title, word.length) };
  }
  const other = OTHER_TYPES.find((type) => type.toLowerCase() === keyword);
  if (other) return { ok: false, unsupported: true, type: other };
  return fail(DIAGRAM_ERRORS.unknownType, { line: header.number, word: word.slice(0, 40) });
}

// ── Flowcharts ──────────────────────────────────────────────────────────────

const DIRECTIONS: Record<string, Direction> = {
  TB: "TB",
  TD: "TB",
  BT: "BT",
  LR: "LR",
  RL: "RL",
  ">": "LR",
  "<": "RL",
  "^": "BT",
  V: "TB",
};

// A node's id: letters, digits and _, with a single - or . between them
// (`api-gateway`, `v1.2`) — never two, which is where a link starts.
const ID = /[\p{L}\p{N}_](?:[\p{L}\p{N}_]|[.-](?=[\p{L}\p{N}_]))*/uy;
const CLASS_NAME = /[\w-]+/y;

/** Each shape's opening and the closings that may end it, and the shape that closing makes. */
const OPENERS: { open: string; closes: [string, Shape][] }[] = [
  { open: "(((", closes: [[")))", "doublecircle"]] },
  { open: "((", closes: [["))", "circle"]] },
  { open: "([", closes: [["])", "stadium"]] },
  { open: "(", closes: [[")", "round"]] },
  { open: "[[", closes: [["]]", "subroutine"]] },
  { open: "[(", closes: [[")]", "cylinder"]] },
  {
    open: "[/",
    closes: [
      ["/]", "parallelogram"],
      ["\\]", "trapezoid"],
    ],
  },
  {
    open: "[\\",
    closes: [
      ["\\]", "parallelogramAlt"],
      ["/]", "trapezoidAlt"],
    ],
  },
  { open: "[", closes: [["]", "rect"]] },
  { open: "{{", closes: [["}}", "hexagon"]] },
  { open: "{", closes: [["}", "rhombus"]] },
  { open: ">", closes: [["]", "asymmetric"]] },
];

interface LinkKind {
  line: LinkLine;
  start: LinkEnd;
  end: LinkEnd;
  length: number;
}

const END_OF: Record<string, LinkEnd> = { "<": "arrow", ">": "arrow", o: "circle", x: "cross" };
const endOf = (c: string | undefined): LinkEnd => (c ? (END_OF[c] ?? "none") : "none");

// A whole link: `-->`, `---`, `--o`, `--x`, `<-->`, `o--o`, `==>`, `===`,
// `-.->`, `-.-`, `~~~`, and their longer spellings.
const FULL_LINKS: { re: RegExp; line: LinkLine }[] = [
  { re: /([<ox]?)(-{2,})([->ox])/y, line: "solid" },
  { re: /([<ox]?)(={2,})([=>ox])/y, line: "thick" },
  { re: /([<ox]?)-?(\.+)-([>ox]?)/y, line: "dotted" },
  { re: /(~{3,})/y, line: "invisible" },
];
// The opening of a link with its text inside: `-- text -->`, `== text ==>`, `-. text .->`.
const OPEN_LINK = /([<ox]?)(--|==|-\.)/y;
const CLOSE_LINK: Record<string, RegExp> = {
  "--": /(-{2,})([->ox])/g,
  "==": /(={2,})([=>ox])/g,
  "-.": /-?(\.+)-([>ox]?)/g,
};

interface SubgraphDraft extends Subgraph {
  /** The nodes named inside it, in order: the ones nobody nearer has claimed become its own. */
  named: string[];
  line: number;
}

/** A line being read, a statement at a time. */
class Cursor {
  pos = 0;
  constructor(
    readonly text: string,
    readonly line: number,
  ) {}

  get done(): boolean {
    return this.pos >= this.text.length;
  }

  peek(n = 1): string {
    return this.text.slice(this.pos, this.pos + n);
  }

  skipSpace(): void {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos]!)) this.pos++;
  }

  /** Match a sticky pattern here and move past it. */
  take(re: RegExp): RegExpExecArray | null {
    re.lastIndex = this.pos;
    const m = re.exec(this.text);
    if (m) this.pos = re.lastIndex;
    return m;
  }

  /** The rest of the statement: up to a `;` outside quotes, or the end of the line. */
  restOfStatement(): string {
    let quoted = false;
    let i = this.pos;
    for (; i < this.text.length; i++) {
      const c = this.text[i];
      if (c === '"') quoted = !quoted;
      else if (c === ";" && !quoted) break;
    }
    const rest = this.text.slice(this.pos, i);
    this.pos = i;
    return rest.trim();
  }

  /** What is here, shortened, for an error to quote. */
  token(): string {
    const rest = this.text.slice(this.pos).trim();
    const word = /^\S+/.exec(rest)?.[0] ?? rest;
    return word.length > 24 ? `${word.slice(0, 23)}…` : word;
  }
}

const KEYWORD = /(subgraph|end|classDef|class|style|linkStyle|click|direction|accTitle|accDescr)(?=[\s:;{]|$)/y;

function readFlowchart(header: Line, body: Line[], title: string, keywordLength: number): Flowchart {
  const flow = new FlowReader();

  // The header: the direction, and maybe the first statements after a `;`.
  const head = new Cursor(header.text, header.number);
  head.skipSpace();
  head.pos += keywordLength;
  head.skipSpace();
  let direction: Direction = "TB";
  if (!head.done && head.peek() !== ";") {
    const word = /\S+?(?=;|\s|$)/y;
    const m = head.take(word);
    const dir = m ? DIRECTIONS[m[0].toUpperCase()] : undefined;
    if (!dir) fail(DIAGRAM_ERRORS.badDirection, { line: header.number, value: m?.[0] ?? head.token() });
    direction = dir!;
  }
  head.skipSpace();
  if (!head.done) {
    if (head.peek() !== ";") fail(DIAGRAM_ERRORS.unexpected, { line: header.number, text: head.token() });
    flow.statements(head);
  }

  let skipping: number | null = null; // an accDescr { … } spanning lines
  for (const line of body) {
    if (skipping !== null) {
      if (line.text.includes("}")) skipping = null;
      continue;
    }
    if (isSkipped(line.text)) continue;
    if (/^\s*accDescr\s*\{/.test(line.text)) {
      if (!line.text.includes("}")) skipping = line.number;
      continue;
    }
    flow.statements(new Cursor(line.text, line.number));
  }
  return flow.finish(title, direction);
}

class FlowReader {
  private readonly nodes = new Map<string, { id: string; text: string; shape: Shape }>();
  private readonly links: FlowLink[] = [];
  private readonly subgraphs: SubgraphDraft[] = [];
  private readonly open: SubgraphDraft[] = [];
  private readonly parents = new Map<string, string>();
  private readonly classDefs = new Map<string, Paint>();
  private readonly classesOf = new Map<string, string[]>();
  private readonly styles = new Map<string, Paint>();
  private autoId = 0;

  /** Every statement on a line, `;` between them. */
  statements(cur: Cursor): void {
    for (;;) {
      cur.skipSpace();
      if (cur.done) return;
      if (cur.peek() === ";") {
        cur.pos++;
        continue;
      }
      this.statement(cur);
      cur.skipSpace();
      if (!cur.done && cur.peek() !== ";") this.unexpected(cur);
    }
  }

  private unexpected(cur: Cursor): never {
    const text = cur.token();
    const key = /^[\][(){}]/.test(text) ? DIAGRAM_ERRORS.unexpectedBracket : DIAGRAM_ERRORS.unexpected;
    return fail(key, { line: cur.line, text });
  }

  private statement(cur: Cursor): void {
    const start = cur.pos;
    const kw = cur.take(KEYWORD);
    if (kw) {
      const keyword = kw[1]!;
      // `end` and `class` are words a node may not be named, as in Mermaid;
      // the others only count as keywords where a statement starts.
      const rest = cur.restOfStatement();
      switch (keyword) {
        case "subgraph":
          return this.openSubgraph(rest, cur.line);
        case "end":
          if (rest) {
            cur.pos = start + 3;
            this.unexpected(cur);
          }
          return this.closeSubgraph(cur.line);
        case "classDef":
          return this.classDef(rest, cur.line);
        case "class":
          return this.classStatement(rest, cur.line);
        case "style":
          return this.style(rest, cur.line);
        default:
          // linkStyle, click, direction, accTitle, accDescr: they style a
          // link, link to a page or a script, or describe the picture to a
          // screen reader by other means than ours. Read past, not drawn.
          return;
      }
    }
    this.linkStatement(cur);
  }

  // ── nodes and links ──

  private linkStatement(cur: Cursor): void {
    let from = this.group(cur);
    if (!from) this.unexpected(cur);
    for (;;) {
      cur.skipSpace();
      if (cur.done || cur.peek() === ";") return;
      const link = this.link(cur);
      if (!link) this.unexpected(cur);
      cur.skipSpace();
      const to = this.group(cur);
      if (!to) fail(DIAGRAM_ERRORS.missingNode, { line: cur.line, text: link!.written });
      for (const a of from!) {
        for (const b of to!) this.links.push({ from: a, to: b, text: link!.text, ...link!.kind });
      }
      from = to;
    }
  }

  /** `A`, or `A & B & C`: the ids, each node noted. Null when no node starts here. */
  private group(cur: Cursor): string[] | null {
    const first = this.node(cur);
    if (!first) return null;
    const ids = [first];
    for (;;) {
      const back = cur.pos;
      cur.skipSpace();
      if (cur.peek() !== "&") {
        cur.pos = back;
        return ids;
      }
      cur.pos++;
      cur.skipSpace();
      const next = this.node(cur);
      if (!next) fail(DIAGRAM_ERRORS.missingNode, { line: cur.line, text: "&" });
      ids.push(next!);
    }
  }

  /** A node: its id, maybe its shape and text, maybe `:::class`. */
  private node(cur: Cursor): string | null {
    const m = cur.take(ID);
    if (!m) return null;
    const id = m[0];
    if (id === "end" || id === "subgraph") {
      cur.pos -= id.length;
      return null;
    }
    this.mention(id);
    if (cur.peek(2) === "@{") {
      fail(DIAGRAM_ERRORS.unknownShape, { line: cur.line, id, shape: "@{ … }" });
    }
    if (/^[[({>]/.test(cur.peek())) this.shape(cur, id);
    while (cur.peek(3) === ":::") {
      cur.pos += 3;
      const cls = cur.take(CLASS_NAME);
      if (!cls) this.unexpected(cur);
      this.addClasses(id, [cls![0]]);
    }
    return id;
  }

  private mention(id: string): void {
    if (!this.nodes.has(id)) this.nodes.set(id, { id, text: id, shape: "rect" });
    const inside = this.open.at(-1);
    if (inside && !inside.named.includes(id)) inside.named.push(id);
  }

  /**
   * A node's shape and text. The longest opening that has its closing on the
   * line wins, so `[(a)]` is a cylinder and `[(a) b]` a box. Text in double
   * quotes may hold any character, the shape's brackets included.
   */
  private shape(cur: Cursor, id: string): void {
    const start = cur.pos;
    const candidates = OPENERS.filter((o) => cur.text.startsWith(o.open, start));
    for (const opener of candidates) {
      cur.pos = start + opener.open.length;
      const leading = /\s*/y;
      cur.take(leading);
      if (cur.peek() === '"') {
        // Quoted: the opening is settled by what comes before the quote.
        const close = cur.text.indexOf('"', cur.pos + 1);
        if (close === -1) fail(DIAGRAM_ERRORS.unclosedQuote, { line: cur.line });
        const text = cur.text.slice(cur.pos, close + 1);
        cur.pos = close + 1;
        cur.skipSpace();
        const shape = opener.closes.find(([c]) => cur.text.startsWith(c, cur.pos));
        if (shape) {
          cur.pos += shape[0].length;
          return this.define(id, cleanText(text), shape[1]);
        }
        // Another opening may take this quote (`[` where `[(` failed): try it,
        // and say what is wrong only when none does.
        if (opener !== candidates.at(-1)) continue;
        const after = /[\])}/\\]+/y;
        after.lastIndex = cur.pos;
        const written = after.exec(cur.text)?.[0];
        if (written) fail(DIAGRAM_ERRORS.unknownShape, { line: cur.line, id, shape: `${opener.open} … ${written}` });
        return fail(DIAGRAM_ERRORS.unclosedText, { line: cur.line, id, close: opener.closes[0]![0] });
      }
      // Unquoted: up to the first of the opening's closings.
      let best: { at: number; close: string; shape: Shape } | null = null;
      for (const [close, shape] of opener.closes) {
        const at = cur.text.indexOf(close, cur.pos);
        if (at !== -1 && (!best || at < best.at)) best = { at, close, shape };
      }
      if (!best) continue;
      const text = cur.text.slice(cur.pos, best.at);
      cur.pos = best.at + best.close.length;
      return this.define(id, cleanText(text), best.shape);
    }
    const longest = candidates[0]!;
    cur.pos = start;
    return fail(DIAGRAM_ERRORS.unclosedText, { line: cur.line, id, close: longest.closes[0]![0] });
  }

  private define(id: string, text: string, shape: Shape): void {
    // As in Mermaid, the last node statement with a shape says what it is;
    // a bare mention keeps it.
    this.nodes.set(id, { id, text, shape });
  }

  /** A link at the cursor, with its text if it has any. Null when there is none. */
  private link(cur: Cursor): { kind: LinkKind; text: string; written: string } | null {
    const start = cur.pos;
    for (const { re, line } of FULL_LINKS) {
      const m = cur.take(re);
      if (!m) continue;
      const kind: LinkKind =
        line === "invisible"
          ? { line, start: "none", end: "none", length: m[1]!.length - 2 }
          : {
              line,
              start: endOf(m[1]),
              end: endOf(m[3]),
              length: Math.max(1, m[2]!.length - (line === "dotted" ? 0 : 1)),
            };
      const written = cur.text.slice(start, cur.pos);
      return { kind, text: this.pipeText(cur), written };
    }
    const open = cur.take(OPEN_LINK);
    if (!open) return null;
    // `-- text -->`: the text runs to the closing of the same kind.
    const closing = CLOSE_LINK[open[2]!]!;
    closing.lastIndex = cur.pos;
    const close = closing.exec(cur.text);
    // Not past the end of the statement: a ; that is not an entity's, outside quotes.
    const between = close ? cur.text.slice(cur.pos, close.index) : "";
    if (!close || (STATEMENT_END.test(between) && !between.includes('"'))) {
      const shown = open[2] === "--" ? "-->" : open[2] === "==" ? "==>" : ".->";
      return fail(DIAGRAM_ERRORS.unclosedLink, { line: cur.line, close: shown });
    }
    const text = cleanText(cur.text.slice(cur.pos, close.index));
    cur.pos = closing.lastIndex;
    const line: LinkLine = open[2] === "--" ? "solid" : open[2] === "==" ? "thick" : "dotted";
    const kind: LinkKind = {
      line,
      start: endOf(open[1]),
      end: endOf(close[2]),
      length: Math.max(1, close[1]!.length - (line === "dotted" ? 0 : 1)),
    };
    return { kind, text, written: cur.text.slice(start, cur.pos) };
  }

  /** `|text|` after a link. */
  private pipeText(cur: Cursor): string {
    const back = cur.pos;
    cur.skipSpace();
    if (cur.peek() !== "|") {
      cur.pos = back;
      return "";
    }
    // Quoted text may hold a pipe of its own.
    const open = cur.pos + 1 + (/^\s*/.exec(cur.text.slice(cur.pos + 1))?.[0].length ?? 0);
    const quoteEnd = cur.text[open] === '"' ? cur.text.indexOf('"', open + 1) : -1;
    const close = cur.text.indexOf("|", quoteEnd === -1 ? cur.pos + 1 : quoteEnd);
    if (close === -1) fail(DIAGRAM_ERRORS.unclosedLabel, { line: cur.line });
    const text = cleanText(cur.text.slice(cur.pos + 1, close));
    cur.pos = close + 1;
    return text;
  }

  // ── subgraphs ──

  private openSubgraph(rest: string, line: number): void {
    let id: string;
    let title: string;
    const withTitle = /^([^\s[]+)\s*\[(.*)\]$/.exec(rest);
    if (withTitle) {
      id = withTitle[1]!;
      title = cleanText(withTitle[2]!);
    } else if (/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(rest)) {
      id = rest;
      title = rest;
    } else {
      // A title with spaces, or in quotes: it names nothing a link could use.
      id = `\u0001subgraph${++this.autoId}`;
      title = cleanText(rest);
    }
    if (this.subgraphs.some((s) => s.id === id)) id = `${id}\u0001${++this.autoId}`;
    const parent = this.open.at(-1) ?? null;
    const sub: SubgraphDraft = { id, title, parent: parent?.id ?? null, paint: {}, named: [], line };
    this.subgraphs.push(sub);
    this.open.push(sub);
  }

  private closeSubgraph(line: number): void {
    const sub = this.open.pop();
    if (!sub) fail(DIAGRAM_ERRORS.endWithoutSubgraph, { line });
    // The nodes named inside it that no inner subgraph has claimed become
    // its own — inner ones close first, so they claim first, as in Mermaid.
    for (const id of sub!.named) if (!this.parents.has(id)) this.parents.set(id, sub!.id);
  }

  // ── styles ──

  private classDef(rest: string, line: number): void {
    const m = /^([\w-]+(?:\s*,\s*[\w-]+)*)\s+(\S.*)$/.exec(rest);
    if (!m) fail(DIAGRAM_ERRORS.badStatement, { line, example: "classDef warn fill:#fde68a,stroke:#d97706" });
    const paint = parsePaint(m![2]!);
    for (const name of m![1]!.split(",")) this.classDefs.set(name.trim(), paint);
  }

  private classStatement(rest: string, line: number): void {
    const m = /^(.+?)\s+([\w-]+(?:\s*,\s*[\w-]+)*)$/.exec(rest);
    if (!m) fail(DIAGRAM_ERRORS.badStatement, { line, example: "class A,B warn" });
    const names = m![2]!.split(",").map((n) => n.trim());
    for (const id of m![1]!.split(",")) {
      const node = id.trim();
      if (node) this.addClasses(node, names);
    }
  }

  private style(rest: string, line: number): void {
    const m = /^([^\s,]+)\s+(\S.*)$/.exec(rest);
    if (!m) fail(DIAGRAM_ERRORS.badStatement, { line, example: "style A fill:#fde68a,stroke:#d97706" });
    this.styles.set(m![1]!, { ...this.styles.get(m![1]!), ...parsePaint(m![2]!) });
  }

  private addClasses(id: string, names: string[]): void {
    this.classesOf.set(id, [...(this.classesOf.get(id) ?? []), ...names]);
  }

  /** What an id is painted with: `default`, then its classes in order, then its own `style`. */
  private paintOf(id: string, isNode: boolean): Paint {
    const layers: Paint[] = [];
    if (isNode) layers.push(this.classDefs.get("default") ?? {});
    for (const name of this.classesOf.get(id) ?? []) layers.push(this.classDefs.get(name) ?? {});
    layers.push(this.styles.get(id) ?? {});
    return Object.assign({}, ...layers) as Paint;
  }

  finish(title: string, direction: Direction): Flowchart {
    const unclosed = this.open.at(-1);
    if (unclosed) {
      fail(DIAGRAM_ERRORS.unclosedSubgraph, { line: unclosed.line, name: unclosed.title || "subgraph" });
    }
    // A subgraph and a node by the same id are the subgraph: a link to that
    // id is a link to the box.
    const subgraphIds = new Set(this.subgraphs.map((s) => s.id));
    const nodes: FlowNode[] = [];
    for (const node of this.nodes.values()) {
      if (subgraphIds.has(node.id)) continue;
      nodes.push({ ...node, paint: this.paintOf(node.id, true), parent: this.parents.get(node.id) ?? null });
    }
    if (nodes.length > MAX_NODES) fail(DIAGRAM_ERRORS.tooManyNodes, { count: nodes.length, max: MAX_NODES });
    if (this.links.length > MAX_LINKS) fail(DIAGRAM_ERRORS.tooManyLinks, { count: this.links.length, max: MAX_LINKS });
    const subgraphs = this.subgraphs.map(({ id, title, parent }) => ({
      id,
      title,
      parent,
      paint: this.paintOf(id, false),
    }));
    return { kind: "flowchart", title, direction, nodes, links: this.links, subgraphs };
  }
}

// ── Sequence diagrams ───────────────────────────────────────────────────────

const ARROWS: Record<string, { dotted: boolean; head: MessageHead; both: boolean }> = {
  "<<-->>": { dotted: true, head: "arrow", both: true },
  "<<->>": { dotted: false, head: "arrow", both: true },
  "-->>": { dotted: true, head: "arrow", both: false },
  "->>": { dotted: false, head: "arrow", both: false },
  "--x": { dotted: true, head: "cross", both: false },
  "-x": { dotted: false, head: "cross", both: false },
  "--)": { dotted: true, head: "open", both: false },
  "-)": { dotted: false, head: "open", both: false },
  "-->": { dotted: true, head: "none", both: false },
  "->": { dotted: false, head: "none", both: false },
};
const MESSAGE = /^(.+?)\s*(<<-->>|<<->>|-->>|->>|--x|-x|--\)|-\)|-->|->)\s*([+-]?)\s*([^:]+?)\s*(?::(.*))?$/;
const PARTICIPANT = /^(?:create\s+)?(participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i;
const NOTE = /^note\s+(left\s+of|right\s+of|over)\s+([^:]+?)\s*:(.*)$/i;
const BLOCK = /^(loop|alt|opt|par|critical|break|rect|box)(?:\s+(.*))?$/i;
const SECTION = /^(else|and|option)(?:\s+(.*))?$/i;
const SECTION_OF: Record<string, BlockType> = { else: "alt", and: "par", option: "critical" };

interface OpenBlock {
  block: Block | null; // null: a `box`, which groups participants and draws nothing here
  line: number;
  word: string;
}

function readSequence(header: Line, body: Line[], title: string, keywordLength: number): Sequence {
  // Mermaid lets `;` end a statement as a new line does; `#59;` is a
  // semicolon in a text.
  const statements: Line[] = [];
  const afterHeader = header.text.trim().slice(keywordLength).trim();
  if (afterHeader) {
    if (!afterHeader.startsWith(";")) fail(DIAGRAM_ERRORS.unexpected, { line: header.number, text: afterHeader.split(/\s/)[0]! });
    for (const part of afterHeader.slice(1).split(STATEMENT_END)) statements.push({ text: part, number: header.number });
  }
  let skipping = false;
  for (const line of body) {
    if (skipping) {
      if (line.text.includes("}")) skipping = false;
      continue;
    }
    if (isSkipped(line.text)) continue;
    if (/^\s*accDescr\s*\{/.test(line.text)) {
      skipping = !line.text.includes("}");
      continue;
    }
    for (const part of line.text.split(STATEMENT_END)) statements.push({ text: part, number: line.number });
  }

  const participants = new Map<string, Participant>();
  const meet = (id: string): string => {
    const name = id.trim();
    if (!participants.has(name)) participants.set(name, { id: name, label: decodeEntities(name), actor: false });
    return name;
  };
  const active = new Map<string, number>();
  const items: SequenceItem[] = [];
  const stack: OpenBlock[] = [];
  const into = (): SequenceItem[] => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const block = stack[i]!.block;
      if (block) return block.sections.at(-1)!.items;
    }
    return items;
  };
  let numbering: { next: number; step: number } | null = null;
  let messageCount = 0;

  const deactivate = (id: string, line: number) => {
    const n = active.get(id) ?? 0;
    if (!n) fail(DIAGRAM_ERRORS.notActive, { line, name: id });
    active.set(id, n - 1);
  };

  for (const { text: raw, number: line } of statements) {
    const text = raw.trim();
    if (!text || text.startsWith("%%")) continue;

    let m: RegExpExecArray | null;
    if ((m = /^title(?:\s*:\s*|\s+)(.*)$/i.exec(text))) {
      title = seqText(m[1]!);
    } else if ((m = /^autonumber(?:\s+(off)|\s+(\d+)(?:\s+(\d+))?)?$/i.exec(text))) {
      numbering = m[1] ? null : { next: Number(m[2] ?? 1), step: Number(m[3] ?? 1) || 1 };
    } else if ((m = PARTICIPANT.exec(text))) {
      const id = meet(m[2]!);
      const p = participants.get(id)!;
      p.actor = m[1]!.toLowerCase() === "actor";
      if (m[3] !== undefined) p.label = seqText(m[3]);
    } else if ((m = /^(activate|deactivate)\s+(.+)$/i.exec(text))) {
      const id = meet(m[2]!);
      const kind = m[1]!.toLowerCase() as "activate" | "deactivate";
      if (kind === "deactivate") deactivate(id, line);
      else active.set(id, (active.get(id) ?? 0) + 1);
      into().push({ kind, participant: id });
    } else if (/^note\b/i.test(text)) {
      const note = NOTE.exec(text);
      const over = note?.[2]!.split(",").map((s) => s.trim()) ?? [];
      const placement = note ? (note[1]!.toLowerCase().split(/\s+/)[0] as SequenceNote["placement"]) : "over";
      if (!note || over.some((s) => !s) || over.length > (placement === "over" ? 2 : 1)) {
        fail(DIAGRAM_ERRORS.badNote, { line });
      }
      into().push({ kind: "note", placement, over: over.map(meet), text: seqText(note![3]!) });
    } else if ((m = BLOCK.exec(text))) {
      const word = m[1]!.toLowerCase();
      if (word === "box") {
        stack.push({ block: null, line, word });
        continue;
      }
      const type = word as BlockType;
      const label = seqText(m[2] ?? "");
      const block: Block = { kind: "block", type, sections: [{ label: type === "rect" ? "" : label, items: [] }] };
      if (type === "rect") {
        const fill = safeColour(m[2] ?? "");
        if (fill) block.fill = fill;
      }
      into().push(block);
      stack.push({ block, line, word });
    } else if ((m = SECTION.exec(text))) {
      const word = m[1]!.toLowerCase();
      const open = stack.at(-1)?.block;
      if (!open || open.type !== SECTION_OF[word]) {
        fail(DIAGRAM_ERRORS.misplacedSection, { line, word, block: SECTION_OF[word]! });
      }
      open!.sections.push({ label: seqText(m[2] ?? ""), items: [] });
    } else if (/^end$/i.test(text)) {
      if (!stack.pop()) fail(DIAGRAM_ERRORS.endWithoutBlock, { line });
    } else if (/^(?:links?|properties|details)\s*:/i.test(text) || /^destroy\s/i.test(text)) {
      // A participant's menu, its properties, its destruction: not drawn.
    } else if (/^acc(?:Title|Descr)\s*:/.test(text)) {
      // A description for a screen reader: ours is written from the diagram.
    } else if ((m = MESSAGE.exec(text))) {
      const from = meet(m[1]!);
      const to = meet(m[4]!);
      const arrow = ARROWS[m[2]!]!;
      const message: Message = {
        kind: "message",
        from,
        to,
        text: seqText(m[5] ?? ""),
        ...arrow,
        number: null,
        activate: m[3] === "+",
        deactivate: m[3] === "-",
      };
      if (numbering) {
        message.number = numbering.next;
        numbering.next += numbering.step;
      }
      if (message.activate) active.set(to, (active.get(to) ?? 0) + 1);
      if (message.deactivate) deactivate(from, line);
      into().push(message);
      if (++messageCount > MAX_MESSAGES) fail(DIAGRAM_ERRORS.tooManyMessages, { max: MAX_MESSAGES });
    } else {
      fail(DIAGRAM_ERRORS.badMessage, { line, text: text.length > 40 ? `${text.slice(0, 39)}…` : text });
    }
  }

  const unclosed = stack.at(-1);
  if (unclosed) fail(DIAGRAM_ERRORS.unclosedBlock, { line: unclosed.line, block: unclosed.word });
  return { kind: "sequence", title, participants: [...participants.values()], items, messageCount };
}

// ── The diagram as text ─────────────────────────────────────────────────────

/** The arrow a link reads as in words: which way it points, if any way. */
export function linkArrow(start: LinkEnd, end: LinkEnd): string {
  if (start !== "none" && end !== "none") return "↔";
  if (start !== "none") return "←";
  if (end !== "none") return "→";
  return "—";
}

/**
 * A flowchart's links as lines of text — "Write → Good?: yes" — each end by
 * its words, and then any node no link reaches, so every word is in it.
 * Links drawn invisibly (`~~~`) only place things and are left out. The
 * server writes the same lines for a crawler.
 */
export function flowchartLines(chart: Flowchart): string[] {
  const names = new Map<string, string>();
  for (const s of chart.subgraphs) names.set(s.id, plainLabel(s.title));
  for (const n of chart.nodes) names.set(n.id, plainLabel(n.text));
  const name = (id: string) => names.get(id) || id;
  const linked = new Set<string>();
  const lines: string[] = [];
  for (const link of chart.links) {
    if (link.line === "invisible") continue;
    linked.add(link.from).add(link.to);
    const text = plainLabel(link.text);
    lines.push(`${name(link.from)} ${linkArrow(link.start, link.end)} ${name(link.to)}${text ? `: ${text}` : ""}`);
  }
  for (const n of chart.nodes) if (!linked.has(n.id)) lines.push(name(n.id));
  return lines;
}

/** A sequence's messages in order, as text: "Alice → Bob: Hello". */
export function sequenceLines(seq: Sequence): string[] {
  const labels = new Map(seq.participants.map((p) => [p.id, plainLabel(p.label)]));
  const lines: string[] = [];
  const walk = (items: SequenceItem[]) => {
    for (const item of items) {
      if (item.kind === "message") {
        const arrow = item.both ? "↔" : "→";
        const text = plainLabel(item.text);
        lines.push(`${labels.get(item.from)} ${arrow} ${labels.get(item.to)}${text ? `: ${text}` : ""}`);
      } else if (item.kind === "block") {
        for (const section of item.sections) walk(section.items);
      }
    }
  };
  walk(seq.items);
  return lines;
}
