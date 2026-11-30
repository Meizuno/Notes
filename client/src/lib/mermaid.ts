import { Graph, layout } from "@dagrejs/dagre";

import { formatList, plural } from "./i18n";
import {
  DIAGRAM_ERRORS,
  DIAGRAM_LABELS,
  fillText,
  flowchartLines,
  LINE_BREAK,
  MERMAID_KEYWORDS,
  parseDiagram,
  plainLabel,
  sequenceLines,
  type Block,
  type Diagram,
  type Flowchart,
  type FlowLink,
  type FlowNode,
  type LinkEnd,
  type MessageHead,
  type Paint,
  type Sequence,
  type SequenceItem,
  type Shape,
  type Subgraph,
} from "./mermaid-spec";
import { PROSE } from "./prose";

// A ```mermaid block, drawn: a flowchart or a sequence diagram, read by
// lib/mermaid-spec.ts. dagre places a flowchart's nodes and routes its links;
// that is all it does. A sequence diagram is laid out here. Everything is
// drawn here, as plain SVG through the DOM, and every word that comes from
// the note goes in as textContent or an attribute value — never as markup,
// and never in a foreignObject.
//
// The result is an HTML string, returned to the markdown renderer in place of
// the code block. It then passes through the sanitizer like the rest of the
// note: DOMPurify keeps the SVG this file makes, unchanged, and would stop
// anything it got wrong. lib/markdown.ts loads this module only for a note
// that has a diagram: it and dagre are a chunk of their own.
//
// The picture is drawn at its natural size — text at the size it is read —
// and scales down to the column, never up. Past a point it stops shrinking
// and scrolls sideways instead, as a wide table does. It sits in a chart's
// box, and takes everything else from the theme too: the prose font (read
// from the page, to measure with), the corners (main.css's --radius-*, read
// from the page), and the colours, by PROSE's classes, so dark mode is the
// stylesheet's business. A note's own `classDef` / `style` colours, validated
// by the reader, are presentation attributes on the one element they paint.

const SVG_NS = "http://www.w3.org/2000/svg";

/** How text is drawn: px in the picture, which are px on the page at natural size. */
export interface Font {
  size: number;
  weight: number;
}

/** The width a line of text takes in a font. Injectable, so tests can lay out deterministically. */
export type Measure = (text: string, font: Font) => number;

/** The theme's corners — main.css's --radius-chip, -box and -card — in the picture's px. */
export interface Corners {
  chip: number;
  box: number;
  card: number;
}

export interface DrawOptions {
  measure?: Measure;
  /** The theme's corners; read from the page when not given. */
  corners?: Corners;
}

/** How a picture is drawn: its text measured, its corners the theme's. */
interface Look {
  measure: Measure;
  corners: Corners;
}

// The type scale, in px at the picture's natural size. A node's or a
// participant's words a little under the body text; a message, a note or a
// condition a size down from that; a link's label text-xs, as a chart's axes.
const NODE_FONT: Font = { size: 14, weight: 500 };
const TEXT_FONT: Font = { size: 13, weight: 400 };
const EDGE_FONT: Font = { size: 12, weight: 500 };
// A table header's label (PROSE.th): text-xs, extra-bold, upper case, and
// tracking-wide's 0.025em between letters.
const LABEL_FONT: Font = { size: 12, weight: 800 };
const LABEL_TRACKING = 0.025 * LABEL_FONT.size;
const NUMBER_FONT: Font = { size: 10, weight: 700 };
const lineHeight = (font: Font) => Math.round(font.size * 1.35);

// The smallest the picture is drawn at, as a share of its natural size:
// 14px text shrinks to about 9px and no further — past that it scrolls.
const MIN_SCALE = 0.65;
const MARGIN = 4;

type Attrs = Record<string, string | number>;
interface Pt {
  x: number;
  y: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

function svg<K extends keyof SVGElementTagNameMap>(parent: Element, name: K, attrs: Attrs = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(typeof value === "number" ? round(value) : value));
  parent.append(el);
  return el;
}

function html<K extends keyof HTMLElementTagNameMap>(name: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(name);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

// ── Measuring text ──────────────────────────────────────────────────────────

const FALLBACK_FAMILY = '"Nunito Variable", Nunito, ui-sans-serif, system-ui, sans-serif';

/**
 * A line's width by its characters, for where there is no canvas to measure
 * with (the tests' jsdom). Nunito's narrow, wide and capital letters, roughly.
 */
export function estimateWidth(text: string, font: Font): number {
  let em = 0;
  for (const ch of text) {
    if (/[⺀-鿿가-힯豈-﫿＀-￯]/.test(ch)) em += 1;
    else if (/[iljtfr.,:;'|!()[\]{} ]/.test(ch)) em += 0.32;
    else if (/[mwMW@%]/.test(ch)) em += 0.86;
    else if (/[A-Z0-9#&?]/.test(ch)) em += 0.64;
    else em += 0.54;
  }
  return em * font.size * (font.weight >= 600 ? 1.05 : 1);
}

/** The note's own font, as the page draws it, for the canvas to measure with. */
function pageFontFamily(): string {
  try {
    const el = document.querySelector(".prose") ?? document.body;
    const family = el ? getComputedStyle(el).fontFamily : "";
    return family || FALLBACK_FAMILY;
  } catch {
    return FALLBACK_FAMILY;
  }
}

/** A canvas's measureText in the page's font; null where there is no canvas. */
function canvasMeasure(): Measure | null {
  type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  let ctx: Context | null = null;
  try {
    if (typeof OffscreenCanvas !== "undefined") ctx = new OffscreenCanvas(1, 1).getContext("2d");
    // jsdom has a canvas element that only complains when asked to draw.
    if (!ctx && typeof document !== "undefined" && !/jsdom/i.test(navigator.userAgent)) {
      ctx = document.createElement("canvas").getContext("2d");
    }
  } catch {
    ctx = null;
  }
  if (!ctx) return null;
  const context = ctx;
  const family = pageFontFamily();
  const widths = new Map<string, number>();
  return (text, font) => {
    const key = `${font.weight}/${font.size}/${text}`;
    let width = widths.get(key);
    if (width === undefined) {
      context.font = `${font.weight} ${font.size}px ${family}`;
      width = context.measureText(text).width;
      if (widths.size > 5000) widths.clear();
      widths.set(key, width);
    }
    return width;
  };
}

let pageMeasure: Measure | null = null;

// The tokens' sizes at a 16px root, for where the page has none (the tests').
const FALLBACK_CORNERS: Corners = { chip: 6, box: 8, card: 12 };

/** The theme's corners, read off the page as the font is: a change of token reaches the diagrams too. */
function pageCorners(): Corners {
  try {
    const style = getComputedStyle(document.documentElement);
    const rem = parseFloat(style.fontSize) || 16;
    const read = (name: string, fallback: number) => {
      const m = /^([\d.]+)(rem|px)$/.exec(style.getPropertyValue(name).trim());
      return m ? Number(m[1]) * (m[2] === "rem" ? rem : 1) : fallback;
    };
    return {
      chip: read("--radius-chip", FALLBACK_CORNERS.chip),
      box: read("--radius-box", FALLBACK_CORNERS.box),
      card: read("--radius-card", FALLBACK_CORNERS.card),
    };
  } catch {
    return FALLBACK_CORNERS;
  }
}

/** A block of wrapped text and the room it takes. */
interface TextBlock {
  lines: string[];
  width: number;
  height: number;
  font: Font;
}

/**
 * Text broken into lines no wider than `max`: at `<br>`, then between words.
 * A single word wider than the line is cut where it has to be. Every line is
 * measured, so a box drawn around the block holds it.
 */
function wrap(text: string, max: number, font: Font, measure: Measure): TextBlock {
  const lines: string[] = [];
  for (const part of text.split(LINE_BREAK)) {
    let line = "";
    for (let word of part.split(/\s+/).filter(Boolean)) {
      while (word.length > 1 && measure(word, font) > max) {
        let cut = word.length - 1;
        while (cut > 1 && measure(word.slice(0, cut), font) > max) cut--;
        if (line) lines.push(line);
        lines.push(word.slice(0, cut));
        line = "";
        word = word.slice(cut);
      }
      const next = line ? `${line} ${word}` : word;
      if (line && measure(next, font) > max) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  const width = Math.ceil(Math.max(0, ...lines.map((l) => measure(l, font))));
  return { lines, width, height: lines.length * lineHeight(font), font };
}

/** Words in a table header's label style: upper case, a little apart, measured so. */
function labelBlock(text: string, max: number, measure: Measure): TextBlock {
  const tracked: Measure = (t, font) => measure(t, font) + LABEL_TRACKING * [...t].length;
  return wrap(text.toUpperCase(), max, LABEL_FONT, tracked);
}
const LABEL_SPACING: Attrs = { "letter-spacing": round(LABEL_TRACKING) };

/** A text block drawn centred on (x, cy) — or starting at x, with `text-anchor: start`. */
function drawText(parent: Element, block: TextBlock, x: number, cy: number, attrs: Attrs = {}): SVGTextElement {
  const el = svg(parent, "text", {
    x,
    "font-size": block.font.size,
    "font-weight": block.font.weight,
    "text-anchor": "middle",
    ...attrs,
  });
  const lh = lineHeight(block.font);
  const top = cy - block.height / 2;
  block.lines.forEach((line, i) => {
    svg(el, "tspan", { x, y: top + lh * (i + 0.5), dy: "0.35em" }).textContent = line;
  });
  return el;
}

// ── Paint ───────────────────────────────────────────────────────────────────

/**
 * A shape's fill and border: the theme's classes, or the note's own colours
 * as presentation attributes. A class would win over an attribute, so the
 * class is left off whatever the note painted itself.
 */
function paintShape(el: Element, paint: Paint, fill: string, stroke: string, width = 1.5): void {
  const classes: string[] = [];
  if (paint.fill) el.setAttribute("fill", paint.fill);
  else classes.push(fill);
  if (paint.stroke) el.setAttribute("stroke", paint.stroke);
  else classes.push(stroke);
  el.setAttribute("stroke-width", String(paint.strokeWidth ?? width));
  if (paint.strokeDasharray) el.setAttribute("stroke-dasharray", paint.strokeDasharray);
  if (classes.length) el.setAttribute("class", classes.join(" "));
}

function paintText(paint: Paint, fallback: string): Attrs {
  return paint.color ? { fill: paint.color } : { class: fallback };
}

// ── Arrowheads ──────────────────────────────────────────────────────────────

type Head = "arrow" | "open" | "circle" | "cross";

// How far a line stops short of what it points at, so the head — not the
// line under it — ends there.
const HEAD_INSET: Record<Head, number> = { arrow: 7.5, open: 0, circle: 4, cross: 4 };

// Several diagrams can share a page, and a marker is found by id: each
// picture's are numbered apart.
let pictures = 0;

/** The heads a picture uses, defined once in its <defs>, each by an id of its own. */
class Heads {
  private readonly ids = new Map<Head, string>();
  private readonly defs: SVGDefsElement;
  private readonly prefix = `kb-mmd-${++pictures}`;

  constructor(root: SVGSVGElement) {
    this.defs = svg(root, "defs");
  }

  url(head: Head): string {
    let id = this.ids.get(head);
    if (!id) {
      id = `${this.prefix}-${head}`;
      this.ids.set(head, id);
      const marker = svg(this.defs, "marker", {
        id,
        viewBox: "0 0 8 8",
        markerWidth: 8,
        markerHeight: 8,
        markerUnits: "userSpaceOnUse",
        orient: "auto-start-reverse",
        refY: 4,
        refX: head === "arrow" ? 0.5 : head === "open" ? 7.5 : 4,
      });
      if (head === "arrow") svg(marker, "path", { d: "M0,0.5L8,4L0,7.5Z", class: PROSE.diagramHead });
      else if (head === "circle") svg(marker, "circle", { cx: 4, cy: 4, r: 3.5, class: PROSE.diagramHead });
      else {
        svg(marker, "path", {
          d: head === "open" ? "M0.5,0.5L7.5,4L0.5,7.5" : "M1,1L7,7M7,1L1,7",
          fill: "none",
          "stroke-width": 1.5,
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
          class: PROSE.diagramHeadLine,
        });
      }
    }
    return `url(#${id})`;
  }
}

const linkHead = (end: LinkEnd): Head | null => (end === "none" ? null : end);
const messageHead = (head: MessageHead): Head | null => (head === "none" ? null : head);

/** A point moved back toward `toward` by `by` — no further than most of the way there. */
function inset(p: Pt, toward: Pt, by: number): Pt {
  const dx = toward.x - p.x;
  const dy = toward.y - p.y;
  const d = Math.hypot(dx, dy);
  if (!by || !d) return p;
  const k = Math.min(by, d * 0.8) / d;
  return { x: p.x + dx * k, y: p.y + dy * k };
}

// ── Outlines: where a link meets a shape ────────────────────────────────────

type Outline = { circle: number } | { polygon: Pt[] };

function roundedRect(w: number, h: number, r: number): Pt[] {
  const hw = w / 2;
  const hh = h / 2;
  const rr = Math.min(r, hw, hh);
  const corners: [number, number, number][] = [
    [hw - rr, -hh + rr, -Math.PI / 2],
    [hw - rr, hh - rr, 0],
    [-hw + rr, hh - rr, Math.PI / 2],
    [-hw + rr, -hh + rr, Math.PI],
  ];
  const points: Pt[] = [];
  for (const [cx, cy, from] of corners) {
    for (let i = 0; i <= 4; i++) {
      const a = from + (i / 4) * (Math.PI / 2);
      points.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) });
    }
  }
  return points;
}

/**
 * Where the line from a shape's centre out to `from` leaves the shape: the
 * point a link starts or ends at. `from` itself when it is inside.
 */
function clip(outline: Outline, centre: Pt, from: Pt): Pt {
  const dx = from.x - centre.x;
  const dy = from.y - centre.y;
  if ("circle" in outline) {
    const d = Math.hypot(dx, dy);
    if (d <= outline.circle) return from;
    return { x: centre.x + (dx / d) * outline.circle, y: centre.y + (dy / d) * outline.circle };
  }
  let best = -1;
  const pts = outline.polygon;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = (a.x * ey - a.y * ex) / den;
    const u = (a.x * dy - a.y * dx) / den;
    if (t >= 0 && t <= 1 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.max(best, t);
  }
  if (best < 0) return from;
  return { x: centre.x + dx * best, y: centre.y + dy * best };
}

const inside = (b: Box, p: Pt) => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h;

/**
 * A route cut where it leaves a box: a link to a subgraph is laid out to a
 * node inside it, and drawn to the subgraph's edge. `fromEnd` walks the route
 * backwards, for a link that ends at the box.
 */
function cutAtBox(points: Pt[], box: Box, fromEnd: boolean): Pt[] {
  const route = fromEnd ? [...points].reverse() : points;
  for (let i = 0; i + 1 < route.length; i++) {
    const a = route[i]!;
    const b = route[i + 1]!;
    if (!inside(box, a) || inside(box, b)) continue;
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (inside(box, { x: a.x + (b.x - a.x) * mid, y: a.y + (b.y - a.y) * mid })) lo = mid;
      else hi = mid;
    }
    const cut = { x: a.x + (b.x - a.x) * hi, y: a.y + (b.y - a.y) * hi };
    const rest = [cut, ...route.slice(i + 1)];
    return fromEnd ? rest.reverse() : rest;
  }
  return points;
}

/**
 * A route without points on top of each other — a cut can land on one of
 * dagre's — so that its last step still says which way a head points.
 */
function dedupe(points: Pt[]): Pt[] {
  const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y) <= 1;
  const out: Pt[] = [points[0]!];
  for (const p of points.slice(1, -1)) if (!near(p, out.at(-1)!)) out.push(p);
  const last = points.at(-1)!;
  while (out.length > 1 && near(out.at(-1)!, last)) out.pop();
  out.push(last);
  return out;
}

/** A smooth path through a route's points: d3's curveBasis, which dagre's routes are made for. */
function basisPath(points: Pt[]): string {
  const f = (x: number, y: number) => `${round(x)},${round(y)}`;
  const [p0, p1] = points as [Pt, Pt];
  if (points.length === 2) return `M${f(p0.x, p0.y)}L${f(p1.x, p1.y)}`;
  let d = `M${f(p0.x, p0.y)}L${f((5 * p0.x + p1.x) / 6, (5 * p0.y + p1.y) / 6)}`;
  let [x0, y0, x1, y1] = [p0.x, p0.y, p1.x, p1.y];
  const step = (x: number, y: number) => {
    d += `C${f((2 * x0 + x1) / 3, (2 * y0 + y1) / 3)} ${f((x0 + 2 * x1) / 3, (y0 + 2 * y1) / 3)} ${f((x0 + 4 * x1 + x) / 6, (y0 + 4 * y1 + y) / 6)}`;
    [x0, y0, x1, y1] = [x1, y1, x, y];
  };
  for (const p of points.slice(2)) step(p.x, p.y);
  step(x1, y1);
  return `${d}L${f(x1, y1)}`;
}

/** The smallest box around everything drawn, grown as things are placed. */
class Bounds {
  x0 = Infinity;
  y0 = Infinity;
  x1 = -Infinity;
  y1 = -Infinity;

  add(x: number, y: number, w = 0, h = 0): void {
    this.x0 = Math.min(this.x0, x);
    this.y0 = Math.min(this.y0, y);
    this.x1 = Math.max(this.x1, x + w);
    this.y1 = Math.max(this.y1, y + h);
  }

  addBox(b: Box): void {
    this.add(b.x, b.y, b.w, b.h);
  }
}

/**
 * The picture: a viewBox at its natural size, scaled down to the column
 * and never up, with a floor under which it scrolls instead.
 */
function picture(width: number, height: number, label: string): SVGSVGElement {
  const w = Math.ceil(width);
  const h = Math.ceil(height);
  const root = document.createElementNS(SVG_NS, "svg");
  root.setAttribute("viewBox", `0 0 ${w} ${h}`);
  root.setAttribute("width", String(w));
  root.setAttribute("height", String(h));
  // Numbers of our own, never the note's: how small the picture may get.
  root.setAttribute("style", `min-width:${Math.round(w * MIN_SCALE)}px`);
  root.setAttribute("class", PROSE.diagramSvg);
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", label);
  svg(root, "title").textContent = label;
  return root;
}

// ── Flowcharts ──────────────────────────────────────────────────────────────

const NODE_WRAP = 200;
const RHOMBUS_WRAP = 140;
const LINK_WRAP = 160;
const PAD_X = 14;
const PAD_Y = 9;
const RHOMBUS_RATIO = 0.6;
const LOOP = 34;
const CLUSTER_PAD = 12;

const slant = (h: number) => h * 0.4;
const cylinderRy = (w: number) => Math.min(10, w / 2 / (2.5 + w / 50));

/** A node's width and height, for its text and shape. */
function nodeSize(shape: Shape, tw: number, th: number): { w: number; h: number } {
  const w0 = Math.max(tw + 2 * PAD_X, 40);
  const h0 = th + 2 * PAD_Y;
  switch (shape) {
    case "stadium":
    case "hexagon":
    case "asymmetric":
      return { w: w0 + h0 / 2, h: h0 };
    case "subroutine":
      return { w: w0 + 16, h: h0 };
    case "cylinder":
      return { w: w0, h: h0 + 2 * cylinderRy(w0) };
    case "circle":
      return { w: Math.hypot(tw, th) + 18, h: Math.hypot(tw, th) + 18 };
    case "doublecircle":
      return { w: Math.hypot(tw, th) + 28, h: Math.hypot(tw, th) + 28 };
    case "rhombus": {
      // The smallest diamond of this proportion around the text's box.
      const p = (tw + 16) / 2 + (th + 10) / (2 * RHOMBUS_RATIO);
      return { w: 2 * p, h: 2 * p * RHOMBUS_RATIO };
    }
    case "parallelogram":
    case "parallelogramAlt":
      return { w: w0 + slant(h0), h: h0 };
    case "trapezoid":
    case "trapezoidAlt":
      return { w: w0 + 2 * slant(h0), h: h0 };
    default:
      return { w: w0, h: h0 };
  }
}

/**
 * A box-like shape's corner: a rectangle is the theme's chip, a rounded box
 * its card, a stadium all round.
 */
function cornerOf(shape: Shape, h: number, corners: Corners): number {
  const r = shape === "stadium" ? h / 2 : shape === "round" ? corners.card : corners.chip;
  return Math.min(r, h / 2);
}

/** A shape's polygon (or circle), centred on 0,0 — what it is drawn as, and what links are cut against. */
function outlineOf(shape: Shape, w: number, h: number, corners: Corners): Outline {
  const hw = w / 2;
  const hh = h / 2;
  const s = slant(h);
  const poly = (...xy: number[]): Outline => ({
    polygon: Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i]!, y: xy[2 * i + 1]! })),
  });
  switch (shape) {
    case "circle":
    case "doublecircle":
      return { circle: hw };
    case "rhombus":
      return poly(0, -hh, hw, 0, 0, hh, -hw, 0);
    case "hexagon":
      return poly(-hw + h / 4, -hh, hw - h / 4, -hh, hw, 0, hw - h / 4, hh, -hw + h / 4, hh, -hw, 0);
    case "asymmetric":
      return poly(-hw, -hh, hw, -hh, hw, hh, -hw, hh, -hw + h / 4, 0);
    case "parallelogram":
      return poly(-hw + s, -hh, hw, -hh, hw - s, hh, -hw, hh);
    case "parallelogramAlt":
      return poly(-hw, -hh, hw - s, -hh, hw, hh, -hw + s, hh);
    case "trapezoid":
      return poly(-hw + s, -hh, hw - s, -hh, hw, hh, -hw, hh);
    case "trapezoidAlt":
      return poly(-hw, -hh, hw, -hh, hw - s, hh, -hw + s, hh);
    default:
      return { polygon: roundedRect(w, h, cornerOf(shape, h, corners)) };
  }
}

interface PlacedNode {
  node: FlowNode;
  key: string;
  text: TextBlock;
  w: number;
  h: number;
  outline: Outline;
  /** Its centre, once laid out. */
  c: Pt;
  loops: { link: FlowLink; label: TextBlock | null }[];
}

/** Draw a node's shape and words, centred on its place. */
function drawNode(parent: Element, n: PlacedNode, corners: Corners): void {
  const g = svg(parent, "g", { transform: `translate(${round(n.c.x)},${round(n.c.y)})` });
  const { w, h, node } = n;
  const hw = w / 2;
  const hh = h / 2;
  const shapes: Element[] = [];
  // Lines drawn on a shape (a cylinder's rim, a subroutine's bars): its border, never a fill.
  const strokes: Element[] = [];
  let textDy = 0;
  let textDx = 0;
  switch (node.shape) {
    case "circle":
      shapes.push(svg(g, "circle", { r: hw }));
      break;
    case "doublecircle":
      shapes.push(svg(g, "circle", { r: hw }), svg(g, "circle", { r: hw - 5 }));
      break;
    case "cylinder": {
      const ry = cylinderRy(w);
      const body = h - 2 * ry;
      const arc = `a${round(hw)},${round(ry)} 0 0 1`;
      // The silhouette: the top's far half, a side, the bottom's near half, the other side.
      shapes.push(svg(g, "path", { d: `M${round(-hw)},${round(-hh + ry)}${arc} ${round(w)},0v${round(body)}${arc} ${round(-w)},0Z` }));
      // The top's near half, where the lid meets the body.
      strokes.push(svg(g, "path", { d: `M${round(-hw)},${round(-hh + ry)}a${round(hw)},${round(ry)} 0 0 0 ${round(w)},0` }));
      textDy = ry;
      break;
    }
    case "rect":
    case "round":
    case "stadium":
    case "subroutine": {
      shapes.push(svg(g, "rect", { x: -hw, y: -hh, width: w, height: h, rx: cornerOf(node.shape, h, corners) }));
      if (node.shape === "subroutine") {
        strokes.push(svg(g, "path", { d: `M${round(-hw + 8)},${round(-hh)}v${round(h)}M${round(hw - 8)},${round(-hh)}v${round(h)}` }));
      }
      break;
    }
    default: {
      const outline = n.outline as { polygon: Pt[] };
      shapes.push(
        svg(g, "polygon", {
          points: outline.polygon.map((p) => `${round(p.x)},${round(p.y)}`).join(" "),
          "stroke-linejoin": "round",
        }),
      );
      if (node.shape === "asymmetric") textDx = h / 8;
    }
  }
  for (const shape of shapes) paintShape(shape, node.paint, PROSE.diagramNodeFill, PROSE.diagramNodeBorder);
  for (const line of strokes) paintShape(line, { ...node.paint, fill: "none" }, "", PROSE.diagramNodeBorder);
  drawText(g, n.text, textDx, textDy, paintText(node.paint, PROSE.diagramText));
}

interface PlacedCluster {
  sub: Subgraph;
  key: string;
  title: TextBlock | null;
  box: Box;
  depth: number;
}

function flowchartSummary(chart: Flowchart): string {
  const links = chart.links.filter((l) => l.line !== "invisible").length;
  const text = fillText(DIAGRAM_LABELS.flowchart, {
    nodes: plural(DIAGRAM_LABELS.nodes, chart.nodes.length),
    links: plural(DIAGRAM_LABELS.links, links),
  });
  return chart.title ? `${chart.title}: ${text}` : text;
}

function drawFlowchart(chart: Flowchart, { measure, corners }: Look): SVGSVGElement {
  const horizontal = chart.direction === "LR" || chart.direction === "RL";
  const nodes = new Map<string, PlacedNode>();
  chart.nodes.forEach((node, i) => {
    const text = wrap(node.text, node.shape === "rhombus" ? RHOMBUS_WRAP : NODE_WRAP, NODE_FONT, measure);
    const { w, h } = nodeSize(node.shape, text.width, text.height);
    nodes.set(node.id, { node, key: `n${i}`, text, w, h, outline: outlineOf(node.shape, w, h, corners), c: { x: 0, y: 0 }, loops: [] });
  });
  const clusters = new Map<string, PlacedCluster>();
  const depthOf = (s: Subgraph): number => (s.parent ? 1 + depthOf(chart.subgraphs.find((p) => p.id === s.parent)!) : 0);
  chart.subgraphs.forEach((sub, i) => {
    const title = sub.title ? labelBlock(sub.title, NODE_WRAP * 1.5, measure) : null;
    clusters.set(sub.id, { sub, key: `s${i}`, title, box: { x: 0, y: 0, w: 0, h: 0 }, depth: depthOf(sub) });
  });

  // A link to a subgraph is laid out to the first node inside it (dagre
  // links nodes, not boxes) and then drawn to the box's edge.
  const firstLeaf = (id: string): PlacedNode | null => {
    for (const n of nodes.values()) if (n.node.parent === id) return n;
    for (const s of chart.subgraphs) {
      if (s.parent !== id) continue;
      const leaf = firstLeaf(s.id);
      if (leaf) return leaf;
    }
    return null;
  };
  const end = (id: string): { key: string; node: PlacedNode | null; cluster: PlacedCluster | null } => {
    const node = nodes.get(id);
    if (node) return { key: node.key, node, cluster: null };
    const cluster = clusters.get(id)!;
    const leaf = firstLeaf(id);
    return leaf ? { key: leaf.key, node: leaf, cluster } : { key: cluster.key, node: null, cluster: null };
  };

  const g = new Graph({ compound: true, multigraph: true });
  g.setGraph({
    rankdir: chart.direction,
    // A subgraph's border keeps half of nodesep and half of edgesep from what
    // is inside it (from the ranks around it, half of ranksep): room for its title.
    nodesep: horizontal ? 32 : 36,
    ranksep: horizontal ? 48 : 48,
    edgesep: 24,
    marginx: 0,
    marginy: 0,
  });
  g.setDefaultEdgeLabel(() => ({}));

  // Links, first, for the ones that loop back to their own node: dagre does
  // not draw those well, so they are drawn here, in room kept beside the node.
  const routed: { link: FlowLink; from: ReturnType<typeof end>; to: ReturnType<typeof end>; name: string; label: TextBlock | null }[] = [];
  chart.links.forEach((link, i) => {
    const from = end(link.from);
    const to = end(link.to);
    const label = link.text && link.line !== "invisible" ? wrap(link.text, LINK_WRAP, EDGE_FONT, measure) : null;
    if (from.key === to.key && from.node) from.node.loops.push({ link, label });
    else routed.push({ link, from, to, name: `e${i}`, label });
  });

  for (const n of nodes.values()) {
    let { w, h } = n;
    if (n.loops.length) {
      const reach = LOOP + 12 * (n.loops.length - 1);
      const labelW = Math.max(0, ...n.loops.map((l) => (l.label ? l.label.width + 8 : 0)));
      const labelH = n.loops.reduce((sum, l) => sum + (l.label ? l.label.height + 4 : 0), 0);
      // Kept on both sides, so the node stays in line with its neighbours.
      if (horizontal) h += 2 * (reach * 0.75 + labelH + 4);
      else w += 2 * (reach * 0.75 + labelW + 4);
    }
    g.setNode(n.key, { width: w, height: h });
  }
  for (const c of clusters.values()) {
    const empty = !chart.nodes.some((n) => n.parent === c.sub.id) && !chart.subgraphs.some((s) => s.parent === c.sub.id);
    // An empty subgraph is a box of its own, as big as its title.
    g.setNode(c.key, empty ? { width: (c.title?.width ?? 40) + 2 * CLUSTER_PAD, height: (c.title?.height ?? 0) + 36 } : {});
  }
  for (const c of clusters.values()) if (c.sub.parent) g.setParent(c.key, clusters.get(c.sub.parent)!.key);
  for (const n of nodes.values()) if (n.node.parent) g.setParent(n.key, clusters.get(n.node.parent)!.key);
  for (const r of routed) {
    const label = r.label ? { width: r.label.width + 10, height: r.label.height + 4, labelpos: "c" as const } : {};
    g.setEdge(r.from.key, r.to.key, { ...label, minlen: r.link.length }, r.name);
  }

  layout(g);

  for (const n of nodes.values()) {
    const placed = g.node(n.key) as { x: number; y: number };
    n.c = { x: placed.x, y: placed.y };
  }

  const bounds = new Bounds();
  for (const n of nodes.values()) bounds.add(n.c.x - n.w / 2, n.c.y - n.h / 2, n.w, n.h);

  // Subgraphs, the innermost first: each holds what dagre put in it, the
  // boxes inside it, and room for its title.
  const placedClusters = [...clusters.values()].sort((a, b) => b.depth - a.depth);
  for (const c of placedClusters) {
    const placed = g.node(c.key) as { x: number; y: number; width: number; height: number };
    const box: Box = { x: placed.x - placed.width / 2, y: placed.y - placed.height / 2, w: placed.width, h: placed.height };
    const within: Box[] = [];
    for (const n of nodes.values()) if (n.node.parent === c.sub.id) within.push({ x: n.c.x - n.w / 2, y: n.c.y - n.h / 2, w: n.w, h: n.h });
    for (const inner of clusters.values()) if (inner.sub.parent === c.sub.id) within.push(inner.box);
    let x0 = box.x;
    let y0 = box.y;
    let x1 = box.x + box.w;
    let y1 = box.y + box.h;
    for (const b of within) {
      x0 = Math.min(x0, b.x - CLUSTER_PAD);
      x1 = Math.max(x1, b.x + b.w + CLUSTER_PAD);
      y1 = Math.max(y1, b.y + b.h + CLUSTER_PAD);
    }
    const titleRoom = c.title ? c.title.height + 8 : 0;
    const top = within.length ? Math.min(...within.map((b) => b.y)) : y0 + titleRoom;
    y0 = Math.min(y0, top - titleRoom - (within.length ? 4 : 0));
    if (c.title && x1 - x0 < c.title.width + 2 * CLUSTER_PAD) {
      const grow = (c.title.width + 2 * CLUSTER_PAD - (x1 - x0)) / 2;
      x0 -= grow;
      x1 += grow;
    }
    c.box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    bounds.addBox(c.box);
  }

  // The links: each route from dagre, cut where it meets the shapes (or the
  // subgraph's box) at either end, its ends pulled back for their heads.
  interface Route {
    link: FlowLink;
    points: Pt[];
    label: TextBlock | null;
    at: Pt | null;
  }
  const routes: Route[] = [];
  for (const r of routed) {
    if (r.link.line === "invisible") continue;
    const edge = g.edge(r.from.key, r.to.key, r.name) as { points: Pt[]; x?: number; y?: number };
    let points = edge.points.map((p) => ({ x: p.x, y: p.y }));
    if (points.length < 2) continue;
    if (r.from.cluster) points = cutAtBox(points, r.from.cluster.box, false);
    else if (r.from.node) points[0] = clip(r.from.node.outline, r.from.node.c, points[1]!);
    if (r.to.cluster) points = cutAtBox(points, r.to.cluster.box, true);
    else if (r.to.node) points[points.length - 1] = clip(r.to.node.outline, r.to.node.c, points[points.length - 2]!);
    points = dedupe(points);
    routes.push({ link: r.link, points, label: r.label, at: r.label && edge.x !== undefined ? { x: edge.x, y: edge.y! } : null });
    for (const p of points) bounds.add(p.x, p.y);
    if (r.label && edge.x !== undefined) bounds.add(edge.x - r.label.width / 2 - 5, edge.y! - r.label.height / 2 - 2, r.label.width + 10, r.label.height + 4);
  }

  // Self-links: loops on the node's right (top to bottom) or below it (left to right).
  interface Loop {
    link: FlowLink;
    start: Pt;
    c1: Pt;
    c2: Pt;
    end: Pt;
    label: TextBlock | null;
    labelAt: Pt;
  }
  const loops: Loop[] = [];
  for (const n of nodes.values()) {
    let labelOffset = 0;
    const labelsH = n.loops.reduce((sum, l) => sum + (l.label ? l.label.height + 4 : 0), 0) - 4;
    n.loops.forEach(({ link, label }, i) => {
      const reach = LOOP + 12 * i;
      const d = 9 + 3 * i;
      const far = 4 * (n.w + n.h);
      if (horizontal) {
        const start = clip(n.outline, n.c, { x: n.c.x - d, y: n.c.y + far });
        const stop = clip(n.outline, n.c, { x: n.c.x + d, y: n.c.y + far });
        const bottom = n.c.y + n.h / 2 + reach * 0.75;
        loops.push({
          link,
          start,
          c1: { x: start.x - reach * 0.6, y: start.y + reach },
          c2: { x: stop.x + reach * 0.6, y: stop.y + reach },
          end: stop,
          label,
          labelAt: { x: n.c.x, y: bottom + 4 + labelOffset + (label ? label.height / 2 : 0) },
        });
        bounds.add(n.c.x - reach, n.c.y, 2 * reach, n.h / 2 + reach);
        if (label) {
          bounds.add(n.c.x - label.width / 2, bottom + 4 + labelOffset, label.width, label.height);
          labelOffset += label.height + 4;
        }
      } else {
        const start = clip(n.outline, n.c, { x: n.c.x + far, y: n.c.y - d });
        const stop = clip(n.outline, n.c, { x: n.c.x + far, y: n.c.y + d });
        const right = n.c.x + n.w / 2 + reach * 0.75;
        loops.push({
          link,
          start,
          c1: { x: start.x + reach, y: start.y - reach * 0.6 },
          c2: { x: stop.x + reach, y: stop.y + reach * 0.6 },
          end: stop,
          label,
          labelAt: { x: right + 6, y: n.c.y - labelsH / 2 + labelOffset + (label ? label.height / 2 : 0) },
        });
        bounds.add(n.c.x, n.c.y - reach, n.w / 2 + reach, 2 * reach);
        if (label) {
          bounds.add(right + 6, n.c.y - labelsH / 2 + labelOffset, label.width, label.height);
          labelOffset += label.height + 4;
        }
      }
    });
  }

  // ── draw ──
  const width = bounds.x1 - bounds.x0 + 2 * MARGIN;
  const height = bounds.y1 - bounds.y0 + 2 * MARGIN;
  const root = picture(width, height, flowchartSummary(chart));
  const heads = new Heads(root);
  const canvas = svg(root, "g", { transform: `translate(${round(MARGIN - bounds.x0)},${round(MARGIN - bounds.y0)})` });

  // Outer subgraphs first, so the inner ones sit on top of them.
  for (const c of [...placedClusters].reverse()) {
    const rect = svg(canvas, "rect", { x: c.box.x, y: c.box.y, width: c.box.w, height: c.box.h, rx: corners.box });
    paintShape(rect, c.sub.paint, PROSE.diagramGroupFill, PROSE.diagramGroupBorder, 1);
    if (c.title) {
      drawText(canvas, c.title, c.box.x + CLUSTER_PAD, c.box.y + 6 + c.title.height / 2, {
        ...LABEL_SPACING,
        "text-anchor": "start",
        ...paintText(c.sub.paint, PROSE.diagramMutedText),
      });
    }
  }

  const lines = svg(canvas, "g", { fill: "none" });
  const strokeOf = (link: FlowLink): Attrs => ({
    class: PROSE.diagramLine,
    "stroke-width": link.line === "thick" ? 3 : 1.5,
    ...(link.line === "dotted" ? { "stroke-dasharray": "4 4" } : {}),
    "stroke-linecap": "round",
  });
  for (const route of routes) {
    const startHead = linkHead(route.link.start);
    const endHead = linkHead(route.link.end);
    const pts = [...route.points];
    if (startHead) pts[0] = inset(pts[0]!, pts[1]!, HEAD_INSET[startHead]);
    if (endHead) pts[pts.length - 1] = inset(pts[pts.length - 1]!, pts[pts.length - 2]!, HEAD_INSET[endHead]);
    const path = svg(lines, "path", { d: basisPath(pts), ...strokeOf(route.link) });
    if (startHead) path.setAttribute("marker-start", heads.url(startHead));
    if (endHead) path.setAttribute("marker-end", heads.url(endHead));
  }
  for (const loop of loops) {
    const startHead = linkHead(loop.link.start);
    const endHead = linkHead(loop.link.end);
    const start = startHead ? inset(loop.start, loop.c1, HEAD_INSET[startHead]) : loop.start;
    const stop = endHead ? inset(loop.end, loop.c2, HEAD_INSET[endHead]) : loop.end;
    const f = (p: Pt) => `${round(p.x)},${round(p.y)}`;
    const path = svg(lines, "path", { d: `M${f(start)}C${f(loop.c1)} ${f(loop.c2)} ${f(stop)}`, ...strokeOf(loop.link) });
    if (startHead) path.setAttribute("marker-start", heads.url(startHead));
    if (endHead) path.setAttribute("marker-end", heads.url(endHead));
  }

  const labels = svg(canvas, "g");
  for (const route of routes) {
    if (!route.label || !route.at) continue;
    const { label, at } = route;
    svg(labels, "rect", {
      x: at.x - label.width / 2 - 5,
      y: at.y - label.height / 2 - 2,
      width: label.width + 10,
      height: label.height + 4,
      rx: corners.chip,
      class: PROSE.diagramLabelBg,
    });
    drawText(labels, label, at.x, at.y, { class: PROSE.diagramMutedText });
  }
  for (const loop of loops) {
    if (!loop.label) continue;
    const anchor = horizontal ? "middle" : "start";
    drawText(labels, loop.label, loop.labelAt.x, loop.labelAt.y, { class: PROSE.diagramMutedText, "text-anchor": anchor });
  }

  const shapes = svg(canvas, "g");
  for (const n of nodes.values()) drawNode(shapes, n, corners);
  return root;
}

// ── Sequence diagrams ───────────────────────────────────────────────────────

const PARTICIPANT_WRAP = 150;
const MESSAGE_WRAP = 260;
const NOTE_WRAP = 200;
const BOX_PAD_X = 16;
const BOX_PAD_Y = 9;
const BOX_MIN = 72;
const GAP = 32;
const ACTOR_H = 40;
const MESSAGE_GAP = 16;
const SELF_W = 32;
const SELF_H = 22;
const BAR_W = 10;
const BAR_SHIFT = 5;
const NOTE_PAD = 9;
const FRAME_PAD = 10;
// A frame's header: its keyword on a chip, 18 high, with room around it.
const HEADER_H = 28;
const CHIP_H = 18;
const NUMBER_R = 8;

interface Bar {
  p: number;
  level: number;
  y0: number;
  y1: number;
}

interface FrameGeo {
  block: Block;
  /** When it opened: outer frames are drawn before the ones inside them. */
  order: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  header: TextBlock | null;
  kind: TextBlock;
  sections: { y: number; word: TextBlock; label: TextBlock | null }[];
}

const SECTION_WORD: Record<string, string> = { alt: "else", par: "and", critical: "option" };

function sequenceSummary(seq: Sequence): string {
  const text = fillText(DIAGRAM_LABELS.sequence, {
    participants: formatList(seq.participants.map((p) => plainLabel(p.label))),
    messages: plural(DIAGRAM_LABELS.messages, seq.messageCount),
  });
  return seq.title ? `${seq.title}: ${text}` : text;
}

function drawSequence(seq: Sequence, { measure, corners }: Look): SVGSVGElement {
  const parts = seq.participants;
  const index = new Map(parts.map((p, i) => [p.id, i]));
  const at = (id: string) => index.get(id)!;
  const labels = parts.map((p) => wrap(p.label, PARTICIPANT_WRAP, NODE_FONT, measure));
  const boxW = labels.map((l) => Math.max(BOX_MIN, l.width + 2 * BOX_PAD_X));
  const boxH = Math.max(...labels.map((l) => l.height)) + 2 * BOX_PAD_Y;
  const headH = Math.max(
    ...parts.map((p, i) => (p.actor ? ACTOR_H + 4 + labels[i]!.height : boxH)),
  );
  const n = parts.length;

  // ── across: where each participant stands ──
  // Every message, note and loop asks for room between two lifelines; each
  // lifeline then stands as far right of the last as the most demanding of
  // them needs.
  const texts = new Map<object, TextBlock>();
  const needs: { a: number; b: number; d: number }[] = [];
  let leftNeed = 0;
  let rightNeed = 0;
  const need = (a: number, b: number, d: number) => {
    if (a === b) return;
    needs.push(a < b ? { a, b, d } : { a: b, b: a, d });
  };
  // Room beside one lifeline, clear of its neighbour's (and its bar).
  const room = (p: number, side: "left" | "right", d: number) => {
    if (side === "left") {
      if (p > 0) need(p - 1, p, d + BAR_W);
      else leftNeed = Math.max(leftNeed, d);
    } else if (p < n - 1) need(p, p + 1, d + BAR_W);
    else rightNeed = Math.max(rightNeed, d);
  };
  const plan = (items: SequenceItem[]) => {
    for (const item of items) {
      if (item.kind === "message") {
        const text = wrap(item.text, MESSAGE_WRAP, TEXT_FONT, measure);
        texts.set(item, text);
        const a = at(item.from);
        const b = at(item.to);
        const number = item.number !== null ? 2 * NUMBER_R + 4 : 0;
        if (a === b) room(a, "right", SELF_W + 14 + text.width + number);
        else need(a, b, text.width + 24 + number);
      } else if (item.kind === "note") {
        const text = wrap(item.text, NOTE_WRAP, TEXT_FONT, measure);
        texts.set(item, text);
        const w = text.width + 2 * NOTE_PAD;
        const [a, b] = item.over.map(at) as [number, number | undefined];
        if (item.placement === "left") room(a, "left", w + 14);
        else if (item.placement === "right") room(a, "right", w + 14);
        else if (b === undefined || a === b) {
          room(a, "left", w / 2 + 8);
          room(a, "right", w / 2 + 8);
        } else need(a, b, w - 2 * 24);
      } else if (item.kind === "block") {
        for (const section of item.sections) plan(section.items);
      }
    }
  };
  plan(seq.items);

  const x: number[] = [];
  for (let k = 0; k < n; k++) {
    let at = k === 0 ? MARGIN + Math.max(boxW[0]! / 2, leftNeed) : x[k - 1]! + boxW[k - 1]! / 2 + GAP + boxW[k]! / 2;
    for (const { a, b, d } of needs) if (b === k) at = Math.max(at, x[a]! + d);
    x.push(at);
  }
  const contentRight = x[n - 1]! + Math.max(boxW[n - 1]! / 2, rightNeed);

  // ── down: a sweep through the diagram in order ──
  const bars: Bar[] = [];
  const openBars: number[][] = parts.map(() => []);
  const level = (p: number) => openBars[p]!.length;
  /** Where a message touches a lifeline: the edge of its top activation bar facing the other end. */
  const edge = (p: number, right: boolean) => {
    const l = level(p);
    if (!l) return x[p]!;
    return x[p]! + (l - 1) * BAR_SHIFT + (right ? BAR_W / 2 : -BAR_W / 2);
  };
  const activate = (p: number, y: number) => {
    openBars[p]!.push(bars.length);
    bars.push({ p, level: level(p) + 1, y0: y, y1: y });
  };
  const deactivate = (p: number, y: number) => {
    const i = openBars[p]!.pop();
    if (i !== undefined) bars[i]!.y1 = Math.max(y, bars[i]!.y0 + 12);
  };

  interface MessageGeo {
    x1: number;
    x2: number;
    y: number;
    self: boolean;
    text: TextBlock;
    item: Extract<SequenceItem, { kind: "message" }>;
  }
  interface NoteGeo {
    box: Box;
    text: TextBlock;
  }
  const messages: MessageGeo[] = [];
  const notes: NoteGeo[] = [];
  const frames: FrameGeo[] = [];
  // The horizontal reach of what each open frame holds, innermost last.
  const reach: { left: number; right: number }[] = [];
  const touch = (left: number, right: number) => {
    for (const r of reach) {
      r.left = Math.min(r.left, left);
      r.right = Math.max(r.right, right);
    }
  };

  let y = headH + 18;
  let lastArrow: number | null = null;
  let opened = 0;

  const sweep = (items: SequenceItem[]) => {
    for (const item of items) {
      if (item.kind === "message") {
        const text = texts.get(item)!;
        const a = at(item.from);
        const b = at(item.to);
        const self = a === b;
        y += text.height + 6;
        const arrow = y;
        if (item.activate) activate(b, arrow);
        let x1: number;
        let x2: number;
        if (self) {
          x1 = edge(a, true);
          x2 = x1;
          touch(x[a]! - BAR_W, x1 + SELF_W + 8 + text.width);
        } else {
          const rightward = x[b]! > x[a]!;
          x1 = edge(a, rightward);
          x2 = edge(b, !rightward);
          // The lifelines at both ends, with room for their bars.
          touch(Math.min(x[a]!, x[b]!) - BAR_W, Math.max(x[a]!, x[b]!) + BAR_W);
        }
        messages.push({ x1, x2, y: arrow, self, text, item });
        if (item.deactivate) deactivate(a, arrow + (self ? SELF_H : 0));
        y = arrow + (self ? SELF_H : 0) + MESSAGE_GAP;
        lastArrow = arrow;
      } else if (item.kind === "activate" || item.kind === "deactivate") {
        // A bar starts or ends at the message it follows, as in Mermaid.
        const p = at(item.participant);
        const when = lastArrow ?? y;
        if (item.kind === "activate") activate(p, when);
        else deactivate(p, when);
      } else if (item.kind === "note") {
        const text = texts.get(item)!;
        const w = text.width + 2 * NOTE_PAD;
        const h = text.height + 2 * NOTE_PAD;
        const [a, b] = item.over.map(at) as [number, number | undefined];
        let left: number;
        let right: number;
        if (item.placement === "left") {
          right = x[a]! - BAR_W / 2 - 4;
          left = right - w;
        } else if (item.placement === "right") {
          left = x[a]! + BAR_W / 2 + 4;
          right = left + w;
        } else {
          const lo = b === undefined ? x[a]! : Math.min(x[a]!, x[b]!);
          const hi = b === undefined ? x[a]! : Math.max(x[a]!, x[b]!);
          const span = Math.max(w, hi - lo + (b === undefined || a === b ? 0 : 48));
          left = (lo + hi) / 2 - span / 2;
          right = left + span;
        }
        y += 4;
        notes.push({ box: { x: left, y, w: right - left, h }, text });
        touch(left, right);
        y += h + MESSAGE_GAP;
        lastArrow = null;
      } else if (item.kind === "block") {
        const kind = labelBlock(item.type, Infinity, measure);
        const label = item.sections[0]!.label;
        const header = label ? wrap(label, MESSAGE_WRAP, TEXT_FONT, measure) : null;
        const frame: FrameGeo = { block: item, order: opened++, top: y, bottom: 0, left: 0, right: 0, header, kind, sections: [] };
        const headerH = item.type === "rect" ? 4 : Math.max(HEADER_H, (header?.height ?? 0) + 6);
        reach.push({ left: Infinity, right: -Infinity });
        y += headerH + 8;
        lastArrow = null;
        item.sections.forEach((section, i) => {
          if (i > 0) {
            y += 2;
            const word = labelBlock(SECTION_WORD[item.type] ?? "", Infinity, measure);
            const text = section.label ? wrap(section.label, MESSAGE_WRAP, TEXT_FONT, measure) : null;
            frame.sections.push({ y, word, label: text });
            y += Math.max(18, text?.height ?? 0) + 10;
            lastArrow = null;
          }
          sweep(section.items);
        });
        y += 2;
        const r = reach.pop()!;
        const empty = r.left === Infinity;
        frame.left = (empty ? x[0]! - boxW[0]! / 2 : r.left) - FRAME_PAD;
        frame.right = (empty ? contentRight : r.right) + FRAME_PAD;
        // Wide enough for its header and its sections' labels.
        // A keyword's chip starts 6 in and is 12 wider than the word; a condition starts 8 after it.
        const headerW = 6 + kind.width + 12 + (header ? 8 + header.width + 12 : 6);
        const sectionW = Math.max(0, ...frame.sections.map((s) => 6 + s.word.width + 12 + (s.label ? 8 + s.label.width + 12 : 6)));
        frame.right = Math.max(frame.right, frame.left + (item.type === "rect" ? 0 : Math.max(headerW, sectionW)));
        frame.bottom = y;
        frames.push(frame);
        touch(frame.left, frame.right);
        y += MESSAGE_GAP / 2 + 2;
        lastArrow = null;
      }
    }
  };
  sweep(seq.items);

  const footTop = y + 4;
  // A bar nobody deactivated runs to the end of its lifeline.
  parts.forEach((_, p) => {
    while (level(p)) deactivate(p, footTop - 8);
  });
  const total = footTop + headH;

  // ── bounds ──
  const bounds = new Bounds();
  bounds.add(x[0]! - Math.max(boxW[0]! / 2, leftNeed), 0, contentRight - (x[0]! - Math.max(boxW[0]! / 2, leftNeed)), total);
  parts.forEach((_, i) => bounds.add(x[i]! - boxW[i]! / 2, 0, boxW[i]!, total));
  for (const f of frames) bounds.add(f.left, f.top, f.right - f.left, f.bottom - f.top);
  for (const note of notes) bounds.addBox(note.box);
  for (const m of messages) {
    if (m.self) bounds.add(m.x1, m.y - m.text.height - 6, SELF_W + 8 + m.text.width, m.text.height + SELF_H + 6);
    else bounds.add((m.x1 + m.x2) / 2 - m.text.width / 2, m.y - m.text.height - 6, m.text.width, m.text.height);
    if (m.item.number !== null) bounds.add(m.x1 - NUMBER_R, m.y - NUMBER_R, 2 * NUMBER_R, 2 * NUMBER_R);
  }

  // ── draw ──
  const width = bounds.x1 - bounds.x0 + 2 * MARGIN;
  const height = bounds.y1 - bounds.y0 + 2 * MARGIN;
  const root = picture(width, height, sequenceSummary(seq));
  const heads = new Heads(root);
  const canvas = svg(root, "g", { transform: `translate(${round(MARGIN - bounds.x0)},${round(MARGIN - bounds.y0)})` });

  // Tints and frames first, outer ones before the ones inside them; then
  // lifelines, bars, messages, notes, the frames' labels and the boxes.
  frames.sort((a, b) => a.order - b.order);
  for (const f of frames) {
    if (f.block.type !== "rect") {
      drawFrame(canvas, f, corners);
      continue;
    }
    const rect = svg(canvas, "rect", { x: f.left, y: f.top, width: f.right - f.left, height: f.bottom - f.top, rx: corners.box });
    if (f.block.fill) rect.setAttribute("fill", f.block.fill);
    rect.setAttribute("class", f.block.fill ? PROSE.diagramTint : PROSE.diagramGroupFill);
  }
  const blocks = frames.filter((f) => f.block.type !== "rect");

  const lifelines = svg(canvas, "g", { class: PROSE.diagramLifeline, "stroke-width": 1, "stroke-dasharray": "4 4" });
  for (const cx of x) svg(lifelines, "line", { x1: cx, x2: cx, y1: headH, y2: footTop });

  for (const bar of bars) {
    const rect = svg(canvas, "rect", {
      x: x[bar.p]! + (bar.level - 1) * BAR_SHIFT - BAR_W / 2,
      y: bar.y0,
      width: BAR_W,
      height: bar.y1 - bar.y0,
      rx: Math.min(corners.chip, BAR_W / 4),
    });
    paintShape(rect, {}, PROSE.diagramBarFill, PROSE.diagramNodeBorder, 1);
  }

  const lines = svg(canvas, "g", { fill: "none" });
  const words = svg(canvas, "g");
  for (const m of messages) {
    const head = messageHead(m.item.head);
    const attrs: Attrs = {
      class: PROSE.diagramLine,
      "stroke-width": 1.5,
      "stroke-linecap": "round",
      ...(m.item.dotted ? { "stroke-dasharray": "4 4" } : {}),
    };
    let path: SVGPathElement;
    if (m.self) {
      const right = m.x1 + SELF_W;
      const bottom = m.y + SELF_H;
      const endX = head ? m.x1 + HEAD_INSET[head] : m.x1;
      path = svg(lines, "path", {
        d: `M${round(m.x1)},${round(m.y)}H${round(right - 6)}Q${round(right)},${round(m.y)} ${round(right)},${round(m.y + 6)}V${round(bottom - 6)}Q${round(right)},${round(bottom)} ${round(right - 6)},${round(bottom)}H${round(endX)}`,
        ...attrs,
      });
      drawText(words, m.text, m.x1 + 6, m.y - 5 - m.text.height / 2, { class: PROSE.diagramBodyText, "text-anchor": "start" });
    } else {
      const dir = Math.sign(m.x2 - m.x1);
      const x1 = head && m.item.both ? m.x1 + dir * HEAD_INSET[head] : m.x1;
      const x2 = head ? m.x2 - dir * HEAD_INSET[head] : m.x2;
      path = svg(lines, "path", { d: `M${round(x1)},${round(m.y)}H${round(x2)}`, ...attrs });
      drawText(words, m.text, (m.x1 + m.x2) / 2, m.y - 5 - m.text.height / 2, { class: PROSE.diagramBodyText });
    }
    if (head) {
      path.setAttribute("marker-end", heads.url(head));
      if (m.item.both) path.setAttribute("marker-start", heads.url(head));
    }
  }

  for (const note of notes) {
    // The app's notice: the tint, no border.
    svg(canvas, "rect", { x: note.box.x, y: note.box.y, width: note.box.w, height: note.box.h, rx: corners.box, class: PROSE.diagramNodeFill });
    drawText(canvas, note.text, note.box.x + note.box.w / 2, note.box.y + note.box.h / 2, { class: PROSE.diagramBodyText });
  }

  // A frame's keywords and conditions go over the lifelines they cross.
  for (const f of blocks) drawFrameLabels(canvas, f, corners);

  for (const top of [0, footTop]) {
    parts.forEach((p, i) => drawParticipant(canvas, p.actor, labels[i]!, x[i]!, top, boxW[i]!, boxH, headH, top === 0, corners));
  }

  for (const m of messages) {
    if (m.item.number === null) continue;
    svg(canvas, "circle", { cx: m.x1, cy: m.y, r: NUMBER_R, class: PROSE.diagramNumber });
    drawText(canvas, wrap(String(m.item.number), Infinity, NUMBER_FONT, measure), m.x1, m.y, { class: PROSE.diagramNumberText });
  }
  return root;
}

/** A participant's box at the top or the foot of its lifeline — or, for an actor, a figure with its name. */
function drawParticipant(
  parent: Element,
  actor: boolean,
  label: TextBlock,
  cx: number,
  top: number,
  w: number,
  h: number,
  headH: number,
  atTop: boolean,
  corners: Corners,
): void {
  if (!actor) {
    // At the top, boxes stand on the lifelines; at the foot, they hang from them.
    const y = atTop ? top + headH - h : top;
    const rect = svg(parent, "rect", { x: cx - w / 2, y, width: w, height: h, rx: corners.chip });
    paintShape(rect, {}, PROSE.diagramNodeFill, PROSE.diagramNodeBorder);
    drawText(parent, label, cx, y + h / 2, { class: PROSE.diagramText });
    return;
  }
  // A figure: a head, a body, arms and legs, its name under it at the top and over it at the foot.
  const figureTop = atTop ? top : top + label.height + 4;
  const textCy = atTop ? top + ACTOR_H + 4 + label.height / 2 : top + label.height / 2;
  const g = svg(parent, "g", { transform: `translate(${round(cx)},${round(figureTop)})`, "stroke-width": 1.5, "stroke-linecap": "round" });
  const head = svg(g, "circle", { cx: 0, cy: 8, r: 7 });
  paintShape(head, {}, PROSE.diagramNodeFill, PROSE.diagramNodeBorder);
  svg(g, "path", { d: "M0,15V28M-11,20H11M0,28L-9,39M0,28L9,39", fill: "none", class: PROSE.diagramNodeBorder });
  drawText(parent, label, cx, textCy, { class: PROSE.diagramText });
}

/** A loop, alt, opt, par, critical or break: a quiet box, its sections parted by dashed lines. */
function drawFrame(parent: Element, f: FrameGeo, corners: Corners): void {
  const frame = svg(parent, "rect", { x: f.left, y: f.top, width: f.right - f.left, height: f.bottom - f.top, rx: corners.box });
  paintShape(frame, {}, PROSE.diagramGroupFill, PROSE.diagramGroupBorder, 1);
  for (const s of f.sections) {
    svg(parent, "line", {
      x1: f.left,
      x2: f.right,
      y1: s.y,
      y2: s.y,
      class: PROSE.diagramGroupBorder,
      "stroke-width": 1,
      "stroke-dasharray": "4 4",
    });
  }
}

/** A keyword in a table header's label style, on a chip of the header's colour; what follows it in body text. */
function keyword(parent: Element, word: TextBlock, text: TextBlock | null, left: number, cy: number, corners: Corners): void {
  svg(parent, "rect", {
    x: left + 6,
    y: cy - CHIP_H / 2,
    width: word.width + 12,
    height: CHIP_H,
    rx: corners.chip,
    class: PROSE.diagramKeywordFill,
  });
  drawText(parent, word, left + 12, cy, { ...LABEL_SPACING, class: PROSE.diagramMutedText, "text-anchor": "start" });
  if (text) drawText(parent, text, left + 6 + word.width + 12 + 8, cy, { class: PROSE.diagramBodyText, "text-anchor": "start" });
}

/** A frame's keyword and condition, and each section's: over the lifelines they cross. */
function drawFrameLabels(parent: Element, f: FrameGeo, corners: Corners): void {
  keyword(parent, f.kind, f.header, f.left, f.top + Math.max(HEADER_H, (f.header?.height ?? 0) + 6) / 2, corners);
  for (const s of f.sections) keyword(parent, s.word, s.label, f.left, s.y + 4 + Math.max(18, s.label?.height ?? 0) / 2, corners);
}

// ── The figure around the picture ───────────────────────────────────────────

/** The diagram as words, one click away: its links or its messages as a list. */
function textVersion(diagram: Diagram): HTMLElement {
  const details = html("details", PROSE.chartData);
  details.append(html("summary", undefined, fillText(DIAGRAM_LABELS.textVersion)));
  const list = html(diagram.kind === "sequence" ? "ol" : "ul");
  const lines = diagram.kind === "sequence" ? sequenceLines(diagram) : flowchartLines(diagram);
  for (const line of lines) list.append(html("li", undefined, line));
  details.append(list);
  return details;
}

/** The picture in a chart's box, under a chart's title, over a chart's toggle. */
function figure(diagram: Diagram, look: Look): HTMLElement {
  const fig = html("figure", PROSE.chart);
  if (diagram.title) fig.append(html("figcaption", PROSE.chartTitle, diagram.title));
  const scroll = html("div", PROSE.chartScroll);
  scroll.append(diagram.kind === "sequence" ? drawSequence(diagram, look) : drawFlowchart(diagram, look));
  fig.append(scroll, textVersion(diagram));
  return fig;
}

// lucide's triangle-alert and info, inline as the copy button's icons are,
// so they need nothing from the icon bundle.
const WARNING_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg>';
const INFO_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M12 16v-4"></path><path d="M12 8h.01"></path></svg>';

/** A box saying something about the block, above the block itself as code (which the renderer dresses as any other). */
function sourceBox(classes: [string, string], icon: string, heading: string, message: string, source: string): HTMLElement {
  const box = html("div", classes[0]);
  const head = html("div", classes[1]);
  head.innerHTML = icon;
  head.append(heading);
  const pre = html("pre");
  pre.append(html("code", undefined, source.replace(/\n$/, "")));
  box.append(head, html("div", PROSE.chartErrorText, message), pre);
  return box;
}

function errorBox(message: string, source: string): HTMLElement {
  return sourceBox([PROSE.chartError, PROSE.chartErrorHeading], WARNING_ICON, fillText(DIAGRAM_ERRORS.heading), message, source);
}

function unsupportedBox(type: string, source: string): HTMLElement {
  const text = fillText(DIAGRAM_LABELS.unsupportedText, { type, types: formatList([...MERMAID_KEYWORDS]) });
  return sourceBox(
    [PROSE.diagramInfo, PROSE.diagramInfoHeading],
    INFO_ICON,
    fillText(DIAGRAM_LABELS.unsupportedHeading),
    text,
    source,
  );
}

/** A mermaid block's source drawn as HTML. */
export type DrawMermaid = (source: string) => string;

/**
 * A renderer for mermaid blocks: the figure's HTML, a box saying what is
 * wrong with the block, or one saying its type is not drawn yet. Never
 * throws — a diagram that cannot be drawn must not take the note with it.
 */
export function createDrawMermaid(options: DrawOptions = {}): DrawMermaid {
  return (source) => {
    const parsed = parseDiagram(source);
    if (!parsed.ok) {
      return parsed.unsupported ? unsupportedBox(parsed.type, source).outerHTML : errorBox(parsed.error, source).outerHTML;
    }
    const diagram = parsed.diagram;
    const empty = diagram.kind === "sequence" ? !diagram.participants.length : !diagram.nodes.length && !diagram.subgraphs.length;
    if (empty) return errorBox(fillText(DIAGRAM_ERRORS.empty), source).outerHTML;
    try {
      const measure = options.measure ?? (pageMeasure ??= canvasMeasure() ?? estimateWidth);
      return figure(diagram, { measure, corners: options.corners ?? pageCorners() }).outerHTML;
    } catch {
      return errorBox(fillText(DIAGRAM_ERRORS.drawFailed), source).outerHTML;
    }
  };
}

/** The page's renderer: text measured in the note's own font. */
export const drawMermaid: DrawMermaid = createDrawMermaid();
