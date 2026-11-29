// A chart in a note: a fenced block whose info string is `chart`, read here
// into what lib/chart.ts draws.
//
//   ```chart
//   type: bar
//   title: Expenses by month
//   Month, Food, Transport
//   Jan, 120, 40
//   Feb, 90, 55
//   ```
//
// Settings come first, one `key: value` to a line. The rest is CSV: the first
// row names the columns, the first column labels each row (the x axis, a
// pie's slices), and every other column is a series of numbers. Blank lines
// are skipped anywhere.
//
// The server reads the same block for crawlers (server/notes/shared/charts.py)
// by the same rules, so a block is a chart in both places or in neither:
// change the two together.
//
// Nothing here touches the DOM or d3, so it is quick to test — and it ships in
// the chart's own chunk, which a note without a chart never loads.

export const CHART_TYPES = ["line", "bar", "area", "pie", "scatter"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/**
 * The most series a chart draws (a pie: slices), one per colour of the
 * palette in main.css. Past that, colours would repeat and two series could
 * only be told apart by guessing; a table says more.
 */
export const MAX_SERIES = 6;

/**
 * What a reader is told when a block cannot be drawn. One object, in English,
 * so the texts can move into the interface's translations as they are;
 * `{name}` marks a value filled in by `fillText`.
 */
export const CHART_ERRORS = {
  heading: "This chart can't be drawn",
  noType: 'Say which chart to draw with a "type:" line: line, bar, area, pie or scatter.',
  unknownType: 'Unknown chart type "{type}". Use line, bar, area, pie or scatter.',
  unknownSetting: 'Line {line}: unknown setting "{key}". The settings are type, title, stacked and unit.',
  badStacked: 'Line {line}: "stacked" is true or false, not "{value}".',
  noData: "There is no data. Add a header row naming the columns, then a row of values per line.",
  noRows: "The header row has no rows of values under it.",
  noSeries: "Line {line}: the header row needs a label column and at least one column of values.",
  unnamedColumn: "Line {line}: column {column} of the header row has no name.",
  badQuote: "Line {line}: a quoted cell is not closed, or has text after its closing quote.",
  rowLength: "Line {line} has {found} cells, but the header row has {expected}.",
  notNumber: 'Line {line}: "{value}" is not a number.',
  tooManySeries: "A chart draws at most {max} series; this one has {count}.",
  tooManySlices: "A pie draws at most {max} slices; this one has {count}. A bar chart fits more.",
  negativeSlice: 'Line {line}: a pie cannot draw a negative value ("{value}").',
  emptyPie: "A pie needs at least one value above zero.",
  drawFailed: "Something in this block kept it from being drawn.",
} as const;

/** The other words a chart says: its accessible summary and the data table's toggle. */
export const CHART_LABELS = {
  types: {
    line: "Line chart",
    bar: "Bar chart",
    area: "Area chart",
    pie: "Pie chart",
    scatter: "Scatter chart",
  },
  summary: "{type} of {series}",
  summaryBy: "{type} of {series} by {label}",
  data: "Data",
} as const satisfies { types: Record<ChartType, string>; [key: string]: unknown };

/** A text with its `{name}` placeholders filled in. */
export function fillText(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));
}

export interface ChartSeries {
  name: string;
  values: number[];
  /** Each value as the note wrote it — what a tooltip and the table show. */
  raw: string[];
}

export interface Chart {
  type: ChartType;
  title: string;
  /** What the values are counted in ("EUR", "kg"), shown on the value axis. */
  unit: string;
  /** Bars and areas pile up instead of standing side by side. */
  stacked: boolean;
  /** The first column's name: what the rows are ("Month"). May be empty. */
  label: string;
  /** The first column: each row's label, as written. */
  categories: string[];
  /** A scatter's first column as numbers; empty for the other types. */
  xs: number[];
  /** One per value column; a pie keeps only the first. */
  series: ChartSeries[];
}

export type ParsedChart = { ok: true; chart: Chart } | { ok: false; error: string };

// A setting is a word and a colon at the start of a line. A CSV row rarely
// starts that way, and a header cell that must can be quoted.
const SETTING = /^([A-Za-z][\w-]*)\s*:(.*)$/;
// A plain decimal number: an optional sign, `.` for the fraction, an
// optional exponent. No thousands separators — the comma divides cells.
const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const fail = (template: string, values: Record<string, string | number> = {}): ParsedChart => ({
  ok: false,
  error: fillText(template, values),
});

/** A number as the note wrote it, or null when it is not one. */
function numberOf(cell: string): number | null {
  if (!NUMBER.test(cell)) return null;
  const n = Number(cell);
  return Number.isFinite(n) ? n : null;
}

/**
 * One CSV line's cells, each trimmed. A cell in double quotes may hold commas
 * and `""` for a quote; null when such a cell is not closed, or is followed
 * by anything but the next comma.
 */
export function csvCells(line: string): string[] | null {
  const cells: string[] = [];
  let i = 0;
  for (;;) {
    while (i < line.length && /\s/.test(line[i]!)) i++;
    if (line[i] === '"') {
      let cell = "";
      i++;
      for (;;) {
        if (i >= line.length) return null;
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        cell += line[i++];
      }
      while (i < line.length && /\s/.test(line[i]!)) i++;
      if (i < line.length && line[i] !== ",") return null;
      cells.push(cell);
    } else {
      const comma = line.indexOf(",", i);
      const end = comma === -1 ? line.length : comma;
      cells.push(line.slice(i, end).trim());
      i = end;
    }
    if (i >= line.length) return cells;
    i++; // the comma
  }
}

/** Read a chart block's source. Never throws: a block that is not a chart says why. */
export function parseChart(source: string): ParsedChart {
  const lines = source.split(/\r?\n/);
  let type = "";
  let title = "";
  let unit = "";
  let stacked = false;

  let at = 0;
  for (; at < lines.length; at++) {
    const line = lines[at]!.trim();
    if (!line) continue;
    const setting = SETTING.exec(line);
    if (!setting) break;
    const key = setting[1]!.toLowerCase();
    const value = setting[2]!.trim();
    if (key === "type") type = value.toLowerCase();
    else if (key === "title") title = value;
    else if (key === "unit") unit = value;
    else if (key === "stacked") {
      const flag = value.toLowerCase();
      if (flag !== "true" && flag !== "false") return fail(CHART_ERRORS.badStacked, { line: at + 1, value });
      stacked = flag === "true";
    } else return fail(CHART_ERRORS.unknownSetting, { line: at + 1, key: setting[1]! });
  }

  if (!type) return fail(CHART_ERRORS.noType);
  if (!(CHART_TYPES as readonly string[]).includes(type)) return fail(CHART_ERRORS.unknownType, { type });
  const kind = type as ChartType;

  // The CSV: every line left that is not blank, with its number in the block.
  const rows: { line: number; text: string }[] = [];
  for (; at < lines.length; at++) {
    const text = lines[at]!.trim();
    if (text) rows.push({ line: at + 1, text });
  }
  if (!rows.length) return fail(CHART_ERRORS.noData);

  const head = rows[0]!;
  const header = csvCells(head.text);
  if (!header) return fail(CHART_ERRORS.badQuote, { line: head.line });
  if (header.length < 2) return fail(CHART_ERRORS.noSeries, { line: head.line });
  const unnamed = header.findIndex((name, i) => i > 0 && !name);
  if (unnamed !== -1) return fail(CHART_ERRORS.unnamedColumn, { line: head.line, column: unnamed + 1 });
  if (rows.length < 2) return fail(CHART_ERRORS.noRows);

  const categories: string[] = [];
  const xs: number[] = [];
  const series: ChartSeries[] = header.slice(1).map((name) => ({ name, values: [], raw: [] }));
  for (const row of rows.slice(1)) {
    const cells = csvCells(row.text);
    if (!cells) return fail(CHART_ERRORS.badQuote, { line: row.line });
    if (cells.length !== header.length) {
      return fail(CHART_ERRORS.rowLength, { line: row.line, found: cells.length, expected: header.length });
    }
    const label = cells[0]!;
    if (kind === "scatter") {
      const x = numberOf(label);
      if (x === null) return fail(CHART_ERRORS.notNumber, { line: row.line, value: label });
      xs.push(x);
    }
    categories.push(label);
    for (let c = 1; c < cells.length; c++) {
      const cell = cells[c]!;
      const value = numberOf(cell);
      if (value === null) return fail(CHART_ERRORS.notNumber, { line: row.line, value: cell });
      series[c - 1]!.values.push(value);
      series[c - 1]!.raw.push(cell);
    }
  }

  const chart: Chart = { type: kind, title, unit, stacked, label: header[0]!, categories, xs, series };
  if (kind !== "pie") {
    if (series.length > MAX_SERIES) return fail(CHART_ERRORS.tooManySeries, { max: MAX_SERIES, count: series.length });
    return { ok: true, chart };
  }

  // A pie draws its first series, one slice per row.
  const slices = series[0]!;
  if (categories.length > MAX_SERIES) {
    return fail(CHART_ERRORS.tooManySlices, { max: MAX_SERIES, count: categories.length });
  }
  const negative = slices.values.findIndex((v) => v < 0);
  if (negative !== -1) {
    return fail(CHART_ERRORS.negativeSlice, { line: rows[negative + 1]!.line, value: slices.raw[negative]! });
  }
  if (!slices.values.some((v) => v > 0)) return fail(CHART_ERRORS.emptyPie);
  return { ok: true, chart: { ...chart, series: [slices] } };
}
