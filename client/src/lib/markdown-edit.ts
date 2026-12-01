import { t } from "./i18n";

// The editor toolbar's actions, as pure text edits: given the note's text and
// the selection, the new text and the selection to leave behind. The toolbar
// and the keyboard shortcuts (NoteForm) apply them; nothing here touches the
// DOM, so every action is a unit test.
//
// Each action toggles where that reads naturally: bold on bold text unwraps
// it, a bullet on bulleted lines removes the bullets.

export type MarkdownAction =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "link"
  | "heading"
  | "quote"
  | "bullet"
  | "numbered"
  | "task"
  | "codeblock"
  | "chart"
  | "diagram"
  | "footnote"
  | "callout"
  | "math";

export interface TextEdit {
  text: string;
  /** The selection to leave: start and end offsets into `text`. */
  start: number;
  end: number;
}

// The sample a button types with nothing selected is editor.sample.<action>,
// in the interface's language.
const WRAPS: Partial<Record<MarkdownAction, { mark: string }>> = {
  bold: { mark: "**" },
  italic: { mark: "_" },
  strike: { mark: "~~" },
  code: { mark: "`" },
};

// Any list marker a line may already carry, so switching a bulleted line to a
// numbered one replaces the bullet rather than stacking on it. Every
// `replaces` pattern captures the line's indent as its one group.
const LIST_MARKER = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;

export function applyMarkdown(text: string, start: number, end: number, action: MarkdownAction): TextEdit {
  const lo = Math.max(0, Math.min(start, end, text.length));
  const hi = Math.min(text.length, Math.max(start, end));

  const wrap = WRAPS[action];
  if (wrap) return toggleWrap(text, lo, hi, wrap.mark, t(`editor.sample.${action}`));

  switch (action) {
    case "link":
      return link(text, lo, hi);
    case "codeblock":
      return codeBlock(text, lo, hi);
    case "chart":
      return chartBlock(text, lo, hi);
    case "diagram":
      return diagramBlock(text, lo, hi);
    case "footnote":
      return footnote(text, lo, hi);
    case "callout":
      return callout(text, lo, hi);
    case "math":
      return formula(text, lo, hi);
    case "heading":
      return toggleLines(text, lo, hi, /^#{1,6} /, () => "## ", /^()#{1,6} /);
    case "quote":
      return toggleLines(text, lo, hi, /^> ?/, () => "> ", null);
    case "bullet":
      return toggleLines(text, lo, hi, /^\s*[-*+] (?!\[[ xX]\] )/, () => "- ", LIST_MARKER);
    case "numbered":
      return toggleLines(text, lo, hi, /^\s*\d+[.)] /, (i) => `${i + 1}. `, LIST_MARKER);
    case "task":
      return toggleLines(text, lo, hi, /^\s*[-*+] \[[ xX]\] /, () => "- [ ] ", LIST_MARKER);
    default:
      return { text, start: lo, end: hi };
  }
}

function toggleWrap(text: string, lo: number, hi: number, mark: string, placeholder: string): TextEdit {
  const selected = text.slice(lo, hi);
  const n = mark.length;

  // The marks sit just outside the selection: take them away.
  if (text.slice(lo - n, lo) === mark && text.slice(hi, hi + n) === mark && lo >= n) {
    return { text: text.slice(0, lo - n) + selected + text.slice(hi + n), start: lo - n, end: hi - n };
  }
  // The selection includes its marks: take them away.
  if (selected.length >= 2 * n && selected.startsWith(mark) && selected.endsWith(mark)) {
    const inner = selected.slice(n, selected.length - n);
    return { text: text.slice(0, lo) + inner + text.slice(hi), start: lo, end: lo + inner.length };
  }
  const body = selected || placeholder;
  return {
    text: text.slice(0, lo) + mark + body + mark + text.slice(hi),
    start: lo + n,
    end: lo + n + body.length,
  };
}

function link(text: string, lo: number, hi: number): TextEdit {
  const selected = text.slice(lo, hi);
  // A selected address becomes the target; anything else, the label.
  if (/^https?:\/\/\S+$/.test(selected)) {
    const label = "link text";
    return {
      text: `${text.slice(0, lo)}[${label}](${selected})${text.slice(hi)}`,
      start: lo + 1,
      end: lo + 1 + label.length,
    };
  }
  const label = selected || "link text";
  const inserted = `[${label}](url)`;
  const next = text.slice(0, lo) + inserted + text.slice(hi);
  // With a label chosen, the address is what is left to type; without one,
  // the label is.
  if (selected) {
    const url = lo + label.length + 3;
    return { text: next, start: url, end: url + 3 };
  }
  return { text: next, start: lo + 1, end: lo + 1 + label.length };
}

function codeBlock(text: string, lo: number, hi: number): TextEdit {
  const body = text.slice(lo, hi) || "code";
  const before = lo > 0 && text[lo - 1] !== "\n" ? "\n" : "";
  const after = hi < text.length && text[hi] !== "\n" ? "\n" : "";
  const open = `${before}\`\`\`\n`;
  const block = `${open}${body}\n\`\`\`${after}`;
  const start = lo + open.length;
  return { text: text.slice(0, lo) + block + text.slice(hi), start, end: start + body.length };
}

// What a new chart starts as: a bar chart with a little data to overwrite
// (lib/chart-spec.ts has the syntax), in the interface's language.
const chartTitle = () => t("editor.sample.chartTitle");
const chartData = () => t("editor.sample.chartData");

/**
 * A ```chart block at the selection, its title selected to be typed over.
 * Selected text becomes the chart's data — select some CSV and make it a
 * chart — and a sample stands in when nothing is selected.
 */
function chartBlock(text: string, lo: number, hi: number): TextEdit {
  const data = text.slice(lo, hi).replace(/\s+$/, "") || chartData();
  const title = chartTitle();
  const before = lo > 0 && text[lo - 1] !== "\n" ? "\n" : "";
  const after = hi < text.length && text[hi] !== "\n" ? "\n" : "";
  const open = `${before}\`\`\`chart\ntype: bar\ntitle: `;
  const block = `${open}${title}\n${data}\n\`\`\`${after}`;
  const start = lo + open.length;
  return { text: text.slice(0, lo) + block + text.slice(hi), start, end: start + title.length };
}

// What a new diagram starts as: a small flowchart, its words in the
// interface's language (lib/mermaid-spec.ts has the syntax).
const diagramSample = () => t("editor.sample.diagram");
// A selection that is already a whole diagram, its type on its first line.
const DIAGRAM_TYPE = /^\s*(?:flowchart|graph|sequenceDiagram)\b/i;

/**
 * A ```mermaid block at the selection, its statements selected to be typed
 * over. Selected text becomes the diagram: as it is when it starts with its
 * type (pasted Mermaid), else as the statements of a left-to-right flowchart.
 * A sample stands in when nothing is selected.
 */
function diagramBlock(text: string, lo: number, hi: number): TextEdit {
  const selected = text.slice(lo, hi).replace(/\s+$/, "");
  const body = selected || diagramSample();
  const head = DIAGRAM_TYPE.test(body) ? "" : "flowchart LR\n";
  const before = lo > 0 && text[lo - 1] !== "\n" ? "\n" : "";
  const after = hi < text.length && text[hi] !== "\n" ? "\n" : "";
  const open = `${before}\`\`\`mermaid\n${head}`;
  const block = `${open}${body}\n\`\`\`${after}`;
  const start = lo + open.length;
  return { text: text.slice(0, lo) + block + text.slice(hi), start, end: start + body.length };
}

// Footnote labels already in the text, references and definitions alike.
const FOOTNOTE_NUMBER = /\[\^(\d+)\]/g;
// The first line of a footnote's definition.
const FOOTNOTE_LINE = /^ {0,3}\[\^[^\s[\]]+\]:/;
// A line that may carry a definition on: indented, or blank.
const CARRIED_ON = /^(?:\s*$| {2,}|\t)/;

/**
 * A footnote: its reference `[^n]` after the selection, and its definition
 * at the end of the note, its sample text selected to be typed over. n is
 * one past the highest number the note's footnotes use; a definition goes
 * straight under the ones already at the end.
 */
function footnote(text: string, lo: number, hi: number): TextEdit {
  let n = 0;
  for (const found of text.matchAll(FOOTNOTE_NUMBER)) n = Math.max(n, Number(found[1]));
  n++;
  const body = (text.slice(0, hi) + `[^${n}]` + text.slice(hi)).replace(/\s+$/, "");
  // Does the note end with a definition? Its last block, past the lines that
  // carry one on, starts with one.
  const lines = body.split("\n");
  let last = lines.length - 1;
  while (last > 0 && CARRIED_ON.test(lines[last]!)) last--;
  const gap = FOOTNOTE_LINE.test(lines[last]!) ? "\n" : "\n\n";
  const sample = t("editor.sample.footnote");
  const definition = `${gap}[^${n}]: `;
  const start = body.length + definition.length;
  return { text: `${body}${definition}${sample}\n`, start, end: start + sample.length };
}

/**
 * A callout: the selected lines quoted under a `[!NOTE]` marker, the type
 * selected to be changed — or, with nothing selected, a sample on lines of
 * its own, the sample selected. A blank line follows it, so that the next
 * line is not read as more of the quote.
 */
function callout(text: string, lo: number, hi: number): TextEdit {
  const [first, last] = lo === hi ? [lo, hi] : lineSpan(text, lo, hi);
  const selected = text.slice(first, last);
  const body = selected.trim() ? selected : t("editor.sample.callout");
  const before = first > 0 && text[first - 1] !== "\n" ? "\n\n" : "";
  const rest = text.slice(last);
  const after = !rest || rest.startsWith("\n\n") ? "" : rest.startsWith("\n") ? "\n" : "\n\n";
  const marker = "> [!NOTE]\n";
  const quoted = body
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
  const out = text.slice(0, first) + before + marker + quoted + after + text.slice(last);
  if (selected.trim()) {
    const type = first + before.length + "> [!".length;
    return { text: out, start: type, end: type + "NOTE".length };
  }
  const start = first + before.length + marker.length + 2;
  return { text: out, start, end: start + body.length };
}

// What a new formula starts as. TeX, so the same in every language.
const FORMULA_SAMPLE = "E = mc^2";

/**
 * A formula. Inline — `$…$` around the selection, or around a sample — where
 * there is text around it; a selection already in dollars loses them. On a
 * line of its own, or for a selection of several lines, a `$$` block.
 */
function formula(text: string, lo: number, hi: number): TextEdit {
  const selected = text.slice(lo, hi);
  const lineStart = text.lastIndexOf("\n", lo - 1) + 1;
  const lineEnd = text.indexOf("\n", hi);
  const alone = !selected && !text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd).trim();
  if (!selected.includes("\n") && !alone) return toggleWrap(text, lo, hi, "$", FORMULA_SAMPLE);
  const body = selected.replace(/\s+$/, "") || FORMULA_SAMPLE;
  const before = lo > 0 && text[lo - 1] !== "\n" ? "\n" : "";
  const after = hi < text.length && text[hi] !== "\n" ? "\n" : "";
  const open = `${before}$$\n`;
  const start = lo + open.length;
  return { text: text.slice(0, lo) + open + body + "\n$$" + after + text.slice(hi), start, end: start + body.length };
}

/** The whole lines the selection touches: [first line's start, last line's end). */
function lineSpan(text: string, lo: number, hi: number): [number, number] {
  const first = text.lastIndexOf("\n", lo - 1) + 1;
  // A selection ending just after a newline does not take in the next line.
  const stop = hi > lo && text[hi - 1] === "\n" ? hi - 1 : hi;
  const last = text.indexOf("\n", stop);
  return [first, last === -1 ? text.length : last];
}

function toggleLines(
  text: string,
  lo: number,
  hi: number,
  has: RegExp,
  prefix: (i: number) => string,
  replaces: RegExp | null,
): TextEdit {
  const [first, last] = lineSpan(text, lo, hi);
  const lines = text.slice(first, last).split("\n");
  const filled = lines.filter((line) => line.trim() !== "");
  const allHave = filled.length > 0 && filled.every((line) => has.test(line));

  let counter = 0;
  const next = lines.map((line) => {
    if (allHave) return line.replace(has, (m) => m.match(/^\s*/)?.[0] ?? "");
    // Blank lines inside a selection stay blank; a lone blank line is where
    // the cursor wants the marker.
    if (line.trim() === "" && lines.length > 1) return line;
    const marker = prefix(counter++);
    if (replaces && replaces.test(line)) return line.replace(replaces, (_m, indent: string) => `${indent ?? ""}${marker}`);
    return marker + line;
  });

  const block = next.join("\n");
  const out = text.slice(0, first) + block + text.slice(last);
  // A cursor on one empty line lands after the new marker, ready to type.
  if (lo === hi && lines.length === 1 && lines[0]!.trim() === "") {
    const at = first + block.length;
    return { text: out, start: at, end: at };
  }
  return { text: out, start: first, end: first + block.length };
}
