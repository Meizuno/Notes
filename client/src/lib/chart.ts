import { scaleBand, scaleLinear, scalePoint, type ScaleBand, type ScaleLinear } from "d3-scale";
import {
  arc,
  area,
  curveMonotoneX,
  line,
  pie,
  stack,
  stackOffsetDiverging,
  stackOffsetNone,
  type PieArcDatum,
  type Series,
} from "d3-shape";

import { CHART_ERRORS, CHART_LABELS, fillText, parseChart, type Chart, type ChartSeries } from "./chart-spec";
import { PROSE } from "./prose";

// A ```chart block, drawn. d3-scale places things and d3-shape draws the
// lines, areas and slices; everything else is plain DOM, and every word that
// comes from the note goes in as textContent or an attribute value, never as
// markup.
//
// The result is an HTML string, returned to the markdown renderer in place of
// the code block. It then passes through the sanitizer like the rest of the
// note — DOMPurify keeps SVG, so it lets a chart through unchanged, and it
// would stop anything this file got wrong. lib/markdown.ts loads this module
// only for a note that has a chart: d3 is a chunk of its own.
//
// How it looks follows a few fixed rules: thin marks (bars at most 24 wide,
// rounded at their data end and square at the baseline; 2-wide lines; dots
// with a ring in the surface colour), hairline grid lines, a legend whenever
// there is more than one series, text in the text colours and never in a
// series colour, and the numbers themselves one click away in a table. The
// colours are main.css's --kb-chart-*, so dark mode is the stylesheet's
// business.

const SVG_NS = "http://www.w3.org/2000/svg";

// The picture is drawn in these units and scaled to the column's width by its
// viewBox, so a layout decision here (does this label fit?) holds at any size.
const WIDTH = 640;
const HEIGHT = 320;
const PIE_SIZE = 240;
const FONT = 13;
// There is no layout to measure text with while the chart is still a string,
// so text is measured by its length: Nunito's glyphs average a little over
// half its size.
const CHAR_WIDTH = FONT * 0.58;
const LABEL_MAX = 18;
const BAR_MAX = 24;
const GAP = 2;
const RADIUS = 4;
const DOT = 4;
// A line or area gets a dot on every point, each with its value as a tooltip,
// up to this many rows; past it the dots would merge into the line.
const DOTTED_ROWS = 40;

type Attrs = Record<string, string | number>;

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

/** A hover tooltip: an SVG <title> inside the mark. */
function tip(mark: Element, text: string) {
  svg(mark, "title").textContent = text;
}

/** SVG text, its words from the note, cut short past LABEL_MAX with the whole as its tooltip. */
function label(parent: Element, text: string, attrs: Attrs) {
  const el = svg(parent, "text", attrs);
  const short = shorten(text);
  el.textContent = short;
  if (short !== text) tip(el, text);
  return el;
}

const shorten = (text: string) => (text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text);
const textWidth = (text: string) => text.length * CHAR_WIDTH;
const withUnit = (value: string, unit: string) => (unit ? `${value} ${unit}` : value);

/** A colour of the palette, by series (or slice) number. The parser allows no more series than colours. */
const colour = (i: number) => PROSE.chartSeries[i % PROSE.chartSeries.length]!;

/**
 * A bar from its baseline to its data end, the two corners at the data end
 * rounded. SVG's y grows downward, so a bar whose end is above its base stands
 * up and one below hangs down (a negative value).
 */
function barPath(x: number, w: number, base: number, end: number, rounded: boolean): string {
  const dir = end < base ? 1 : -1;
  const r = rounded ? Math.min(RADIUS, Math.abs(end - base), w / 2) : 0;
  const [x0, x1, b, e] = [x, x + w, base, end].map(round) as [number, number, number, number];
  const corner = round(e + dir * r);
  if (!r) return `M${x0},${b}V${e}H${x1}V${b}Z`;
  return `M${x0},${b}V${corner}Q${x0},${e} ${round(x0 + r)},${e}H${round(x1 - r)}Q${x1},${e} ${x1},${corner}V${b}Z`;
}

/** What the chart is, for a screen reader and the picture's own <title>. */
function summary(chart: Chart): string {
  const type = fillText(CHART_LABELS.types[chart.type]);
  const series = chart.series.map((s) => s.name).join(", ");
  const text = chart.label
    ? fillText(CHART_LABELS.summaryBy, { type, series, label: chart.label })
    : fillText(CHART_LABELS.summary, { type, series });
  return chart.title ? `${chart.title}: ${text}` : text;
}

function picture(chart: Chart, width: number, height: number, className: string): SVGSVGElement {
  const root = document.createElementNS(SVG_NS, "svg");
  root.setAttribute("viewBox", `0 0 ${width} ${height}`);
  root.setAttribute("class", className);
  root.setAttribute("role", "img");
  const text = summary(chart);
  root.setAttribute("aria-label", text);
  svg(root, "title").textContent = text;
  return root;
}

// ── Lines, areas, bars and scatters: two axes ───────────────────────────────

/** The value axis' extent: every value — or every stacked total — and zero for anything that fills down to it. */
function valueExtent(chart: Chart, layers: Series<number[], number>[] | null): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  const values = layers ? layers.flatMap((layer) => layer.flatMap(([a, b]) => [a, b])) : chart.series.flatMap((s) => s.values);
  for (const v of values) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  if (chart.type === "bar" || chart.type === "area") {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (lo === hi) {
    // One value throughout: give it room rather than a zero-height axis.
    const pad = Math.abs(lo) / 10 || 1;
    if (chart.type === "bar" || chart.type === "area") return lo < 0 ? [lo - pad, 0] : [0, hi + pad];
    return [lo - pad, hi + pad];
  }
  return [lo, hi];
}

function cartesian(chart: Chart): SVGSVGElement {
  const { type, series, categories } = chart;
  const rows = categories.length;
  const stacked = chart.stacked && (type === "bar" || type === "area") && series.length > 1;
  const layers = stacked
    ? stack<number[], number>()
        .keys(series.map((_, k) => k))
        .value((row, k) => row[k]!)
        .offset(type === "bar" ? stackOffsetDiverging : stackOffsetNone)(
        categories.map((_, i) => series.map((s) => s.values[i]!)),
      )
    : null;

  const y = scaleLinear().domain(valueExtent(chart, layers)).nice(5);
  const [lo, hi] = y.domain() as [number, number];
  const yTicks = y.ticks(5);
  // Round numbers in full below 10 000, compact (10k, 20k) on an axis that reaches it.
  const yFormat = y.tickFormat(5, Math.max(Math.abs(lo), Math.abs(hi)) >= 1e4 ? "~s" : undefined);
  const yLabels = yTicks.map(yFormat);

  const top = chart.unit ? FONT + 18 : 12;
  const bottom = FONT + 15;
  const left = Math.max(24, Math.ceil(Math.max(...yLabels.map(textWidth))) + 12);
  const right = 16;
  y.range([HEIGHT - bottom, top]);

  const root = picture(chart, WIDTH, HEIGHT, PROSE.chartSvg);

  // Grid: a hairline per tick, the zero line a step stronger where the marks stand on it.
  const grid = svg(root, "g", { class: PROSE.chartGrid, "stroke-width": 1, "shape-rendering": "crispEdges" });
  for (const t of yTicks) {
    const at = Math.round(y(t)) + 0.5;
    const line = svg(grid, "line", { x1: left, x2: WIDTH - right, y1: at, y2: at });
    if (t === 0 && (type === "bar" || type === "area")) line.setAttribute("class", PROSE.chartBaseline);
  }

  const texts = svg(root, "g", { class: PROSE.chartText, "font-size": FONT });
  yTicks.forEach((t, i) => {
    svg(texts, "text", { x: left - 8, y: y(t), dy: "0.32em", "text-anchor": "end" }).textContent = yLabels[i]!;
  });
  if (chart.unit) label(texts, chart.unit, { x: 0, y: FONT + 2 });

  const marks = svg(root, "g");
  if (type === "scatter") {
    scatter(chart, y, marks, texts, left, right);
    return root;
  }

  // Rows along the x axis by position, not by label: two rows may share one.
  const index = categories.map((_, i) => i);
  const band = scaleBand<number>().domain(index).range([left, WIDTH - right]).paddingInner(0.2).paddingOuter(0.1);
  const point = scalePoint<number>().domain(index).range([left, WIDTH - right]).padding(0.5);
  const centre = (i: number) => (type === "bar" ? band(i)! + band.bandwidth() / 2 : point(i)!);
  const step = type === "bar" ? band.step() : rows > 1 ? point.step() : WIDTH - left - right;

  // Every row's label, or every second, third… — whatever keeps them apart.
  const widest = Math.max(...categories.map((c) => textWidth(shorten(c))));
  const every = Math.max(1, Math.ceil((widest + 12) / step));
  categories.forEach((c, i) => {
    if (i % every) return;
    const half = textWidth(shorten(c)) / 2;
    const x = Math.min(Math.max(centre(i), half), WIDTH - half);
    label(texts, c, { x, y: HEIGHT - 9, "text-anchor": "middle" });
  });

  const tipFor = (s: ChartSeries, i: number) =>
    `${categories[i]}${series.length > 1 ? ` · ${s.name}` : ""}: ${withUnit(s.raw[i]!, chart.unit)}`;

  if (type === "bar") {
    if (layers) stackedBars(layers, band, y, marks, (k, i) => tipFor(series[k]!, i));
    else groupedBars(series, band, y, marks, tipFor);
    return root;
  }

  // Lines and areas.
  const x = (i: number) => point(i)!;
  series.forEach((s, k) => {
    const g = svg(marks, "g", { class: colour(k) });
    const layer = layers?.[k];
    const tops = layer ? layer.map((d) => d[1]) : s.values;
    if (type === "area") {
      const fill = area<number>()
        .x((_, i) => x(i))
        .y0((_, i) => y(layer ? layer[i]![0] : 0))
        .y1((v) => y(v))
        .curve(curveMonotoneX);
      svg(g, "path", { d: fill(tops) ?? "", fill: "currentColor", "fill-opacity": 0.12 });
    }
    const stroke = line<number>()
      .x((_, i) => x(i))
      .y((v) => y(v))
      .curve(curveMonotoneX);
    svg(g, "path", {
      d: stroke(tops) ?? "",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    });
    if (rows <= DOTTED_ROWS) {
      tops.forEach((v, i) => {
        const dot = svg(g, "circle", { cx: x(i), cy: y(v), r: DOT, fill: "currentColor", class: PROSE.chartRing, "stroke-width": 2 });
        tip(dot, tipFor(s, i));
      });
    }
  });
  return root;
}

type Band = ScaleBand<number>;
type Linear = ScaleLinear<number, number>;

/** Each row's bars side by side, a 2-unit gap between them, centred in the row's band. */
function groupedBars(
  series: ChartSeries[],
  band: Band,
  y: Linear,
  marks: Element,
  tipFor: (s: ChartSeries, i: number) => string,
) {
  const k = series.length;
  const w = Math.max(1, Math.min(BAR_MAX, (band.bandwidth() - GAP * (k - 1)) / k));
  const group = w * k + GAP * (k - 1);
  const base = y(0);
  series.forEach((s, j) => {
    const g = svg(marks, "g", { class: colour(j) });
    s.values.forEach((v, i) => {
      if (!v) return;
      const x = band(i)! + (band.bandwidth() - group) / 2 + j * (w + GAP);
      tip(svg(g, "path", { d: barPath(x, w, base, y(v), true), fill: "currentColor" }), tipFor(s, i));
    });
  });
}

/**
 * Each row's values piled into one bar — negative ones downward from zero.
 * The pieces are parted by a 2-unit gap, and only the outermost piece of
 * each direction is rounded: that is where the bar's data end is.
 */
function stackedBars(
  layers: Series<number[], number>[],
  band: Band,
  y: Linear,
  marks: Element,
  tipFor: (k: number, i: number) => string,
) {
  const w = Math.max(1, Math.min(BAR_MAX, band.bandwidth()));
  const rows = layers[0]?.length ?? 0;
  const groups = layers.map((_, k) => svg(marks, "g", { class: colour(k) }));
  for (let i = 0; i < rows; i++) {
    let lastUp = -1;
    let lastDown = -1;
    layers.forEach((layer, k) => {
      const [a, b] = layer[i]!;
      if (b > a) lastUp = k;
      else if (b < a) lastDown = k;
    });
    layers.forEach((layer, k) => {
      const [a, b] = layer[i]!;
      if (a === b) return;
      const outermost = k === lastUp || k === lastDown;
      const base = y(a);
      let end = y(b);
      if (!outermost) {
        // The end pulled back toward the base leaves the gap to the next
        // piece; a piece no thicker than the gap is not drawn at all.
        if (Math.abs(end - base) <= GAP) return;
        end += end < base ? GAP : -GAP;
      }
      const x = band(i)! + (band.bandwidth() - w) / 2;
      tip(svg(groups[k]!, "path", { d: barPath(x, w, base, end, outermost), fill: "currentColor" }), tipFor(k, i));
    });
  }
}

/** Points at (first column, value), one colour per series. */
function scatter(chart: Chart, y: Linear, marks: Element, texts: Element, left: number, right: number) {
  const lo = Math.min(...chart.xs);
  const hi = Math.max(...chart.xs);
  const pad = lo === hi ? Math.abs(lo) / 10 || 1 : 0;
  const x = scaleLinear()
    .domain([lo - pad, hi + pad])
    .nice(6)
    .range([left + DOT + 2, WIDTH - right - DOT - 2]);
  const format = x.tickFormat(6);
  for (const t of x.ticks(6)) {
    const text = format(t);
    const half = textWidth(text) / 2;
    svg(texts, "text", { x: Math.min(Math.max(x(t), half), WIDTH - half), y: HEIGHT - 9, "text-anchor": "middle" }).textContent = text;
  }
  chart.series.forEach((s, k) => {
    const g = svg(marks, "g", { class: colour(k) });
    s.values.forEach((v, i) => {
      const dot = svg(g, "circle", { cx: x(chart.xs[i]!), cy: y(v), r: DOT, fill: "currentColor", class: PROSE.chartRing, "stroke-width": 2 });
      const at = `${chart.label ? `${chart.label} ` : ""}${chart.categories[i]}`;
      tip(dot, `${at} · ${s.name}: ${withUnit(s.raw[i]!, chart.unit)}`);
    });
  });
}

// ── Pies ────────────────────────────────────────────────────────────────────

const percent = (share: number) => (share > 0 && share < 0.005 ? "<1%" : `${Math.round(share * 100)}%`);

function pieChart(chart: Chart): { root: SVGSVGElement; shares: number[] } {
  const s = chart.series[0]!;
  const total = s.values.reduce((sum, v) => sum + v, 0);
  const shares = s.values.map((v) => v / total);
  const outer = PIE_SIZE / 2 - 4;
  const inner = Math.round(outer * 0.58);
  // d3 pads a ring by an angle at the radius between the two edges; this
  // angle makes the gap between slices 2 units wide.
  const slices = pie<number>()
    .sort(null)
    .padAngle(GAP / Math.hypot(inner, outer))
    .value((v) => v)(s.values);
  const shape = arc<PieArcDatum<number>>().innerRadius(inner).outerRadius(outer).cornerRadius(3);

  const root = picture(chart, PIE_SIZE, PIE_SIZE, PROSE.chartPie);
  const marks = svg(root, "g", { transform: `translate(${PIE_SIZE / 2},${PIE_SIZE / 2})` });
  slices.forEach((slice, i) => {
    if (!slice.value) return;
    const path = svg(marks, "path", { d: shape(slice) ?? "", fill: "currentColor", class: colour(i) });
    tip(path, `${chart.categories[i]}: ${withUnit(s.raw[i]!, chart.unit)} (${percent(shares[i]!)})`);
  });
  return { root, shares };
}

// ── The figure around the picture ───────────────────────────────────────────

function legend(entries: { name: string; value?: string }[]): HTMLElement {
  const box = html("div", PROSE.chartLegend);
  entries.forEach((entry, i) => {
    const item = html("span", PROSE.chartLegendItem);
    const swatch = html("span", `${PROSE.chartSwatch} ${colour(i)}`);
    swatch.setAttribute("aria-hidden", "true");
    item.append(swatch, html("span", undefined, entry.name));
    if (entry.value) item.append(html("span", PROSE.chartLegendValue, entry.value));
    box.append(item);
  });
  return box;
}

/** The numbers behind the picture, as a table one click away: for a reader who wants them, and for colours too alike to tell apart. */
function dataTable(chart: Chart): HTMLElement {
  const details = html("details", PROSE.chartData);
  details.append(html("summary", undefined, fillText(CHART_LABELS.data)));
  const table = html("table");
  const head = html("tr");
  head.append(html("th", undefined, chart.label));
  for (const s of chart.series) head.append(html("th", undefined, chart.unit ? `${s.name} (${chart.unit})` : s.name));
  const thead = html("thead");
  thead.append(head);
  table.append(thead);
  const body = html("tbody");
  chart.categories.forEach((c, i) => {
    const row = html("tr");
    row.append(html("td", undefined, c));
    for (const s of chart.series) row.append(html("td", undefined, s.raw[i]));
    body.append(row);
  });
  table.append(body);
  details.append(table);
  return details;
}

function figure(chart: Chart): HTMLElement {
  const fig = html("figure", PROSE.chart);
  if (chart.title) fig.append(html("figcaption", PROSE.chartTitle, chart.title));
  if (chart.type === "pie") {
    const { root, shares } = pieChart(chart);
    fig.append(root, legend(chart.categories.map((name, i) => ({ name, value: percent(shares[i]!) }))));
  } else {
    const scroll = html("div", PROSE.chartScroll);
    scroll.append(cartesian(chart));
    fig.append(scroll);
    if (chart.series.length > 1) fig.append(legend(chart.series));
  }
  fig.append(dataTable(chart));
  return fig;
}

// lucide's triangle-alert, as the copy button's icons are: inline, so it
// needs nothing from the icon bundle.
const WARNING_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"></path><path d="M12 9v4"></path><path d="M12 17h.01"></path></svg>';

/** Why a block is not drawn, above the block itself as code (which the renderer dresses as any other). */
function errorBox(message: string, source: string): HTMLElement {
  const box = html("div", PROSE.chartError);
  const heading = html("div", PROSE.chartErrorHeading);
  heading.innerHTML = WARNING_ICON;
  heading.append(fillText(CHART_ERRORS.heading));
  const pre = html("pre");
  pre.append(html("code", undefined, source.replace(/\n$/, "")));
  box.append(heading, html("div", PROSE.chartErrorText, message), pre);
  return box;
}

/**
 * A chart block's source, drawn: the figure's HTML, or a box saying what is
 * wrong with the block. Never throws — a chart that cannot be drawn must not
 * take the rest of the note with it.
 */
export function drawChart(source: string): string {
  const parsed = parseChart(source);
  if (!parsed.ok) return errorBox(parsed.error, source).outerHTML;
  try {
    return figure(parsed.chart).outerHTML;
  } catch {
    return errorBox(fillText(CHART_ERRORS.drawFailed), source).outerHTML;
  }
}
