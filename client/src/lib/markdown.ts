import { Lexer, Parser, Renderer, walkTokens, type MarkedOptions, type Token, type Tokens } from "marked";

import type { Highlight } from "./highlight";
import { COLLAPSED_RE } from "./markdown-source";
import { decorate, UPLOADING, UPLOADING_CLASS } from "./prose";
import { sanitize, TASK_ATTR } from "./sanitize";

// Markdown → safe HTML, in the Nuxt app's look.
//
// MDC is Nuxt-only, so the note body is parsed with `marked` (GitHub-flavoured,
// as remark-gfm was) and rendered in three steps:
//   1. marked renders HTML, with a few renderer overrides: heading ids, the
//      GFM task-list classes, task checkboxes as placeholders the sanitizer
//      will only keep from this render, code blocks through Shiki, a
//      ```chart block drawn as a chart (lib/chart.ts), and a ```mermaid
//      block drawn as a diagram (lib/mermaid.ts);
//   2. DOMPurify sanitizes all of it (lib/sanitize.ts) — a note's raw HTML
//      included;
//   3. the result is dressed as the prose components dressed it
//      (lib/prose.ts): classes, the code block's copy button, the grid table,
//      link targets, and the checkboxes put back.
//
// Lexing is separate from rendering so the note view can split the top-level
// blocks into heading sections (markdown-sections.ts) and render each slice on
// its own, which is how the folds work.

const OPTIONS: MarkedOptions = {
  gfm: true,
  // CommonMark line breaks, as remark: a single newline is a space, not <br>.
  breaks: false,
};

// Heading ids, assigned once per document so two "Notes" headings in
// different sections still get distinct anchors. Kept beside the tokens
// rather than written into them.
const headingIds = new WeakMap<Token, string>();

/** The text a heading reads as: inline markup and raw HTML (the fold marker) dropped. */
function plainText(tokens: Token[] | undefined): string {
  let out = "";
  for (const t of tokens ?? []) {
    if (t.type === "html") continue;
    if ("tokens" in t && Array.isArray(t.tokens) && t.tokens.length) out += plainText(t.tokens as Token[]);
    else if ("text" in t && typeof t.text === "string") out += t.text;
  }
  return out;
}

/** GitHub-style heading slug: lower case, punctuation dropped, spaces → "-". */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** The anchor a lexed heading renders with, if its text gives it one. */
export function headingAnchor(token: Token): string | undefined {
  return headingIds.get(token);
}

/**
 * A lexed heading's words as a reader sees them — the text its anchor is
 * made from, with runs of white space made one. Empty for anything else.
 */
export function headingText(token: Token): string {
  if (token.type !== "heading") return "";
  return plainText((token as Tokens.Heading).tokens).replace(/\s+/g, " ").trim();
}

function assignHeadingIds(tokens: Token[]) {
  const seen = new Map<string, number>();
  walkTokens(tokens, (t) => {
    if (t.type !== "heading") return;
    const base = slugify(plainText((t as Tokens.Heading).tokens));
    if (!base) return;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    headingIds.set(t, n ? `${base}-${n}` : base);
  });
}

/**
 * Parse a note into its top-level blocks. Never throws: anything unparseable
 * becomes one plain paragraph. Blank-line (`space`) and link-definition tokens
 * render to nothing and are dropped, so a heading section holds only blocks
 * that draw something.
 */
export function lexMarkdown(src: string): Token[] {
  return lexAll(src).filter(draws);
}

function lexAll(src: string): Token[] {
  let tokens: Token[];
  try {
    tokens = Lexer.lex(src, OPTIONS);
  } catch {
    tokens = [{ type: "paragraph", raw: src, text: src, tokens: [{ type: "text", raw: src, text: src }] } as Token];
  }
  assignHeadingIds(tokens);
  return tokens;
}

const draws = (t: Token) => t.type !== "space" && t.type !== "def";

/**
 * The blocks lexMarkdown gives, each with the source line (0-based) it starts
 * on — what lets the editor's preview scroll along with the text. Each block's
 * `raw` is found in the source from where the last one ended, so a block whose
 * raw the lexer normalised falls back to where the previous one stopped.
 */
export function lexMarkdownLines(src: string): { tokens: Token[]; lines: number[] } {
  const tokens: Token[] = [];
  const lines: number[] = [];
  let cursor = 0;
  let counted = 0;
  let line = 0;
  for (const t of lexAll(src)) {
    const at = t.raw ? src.indexOf(t.raw, cursor) : -1;
    const start = at === -1 ? cursor : at;
    for (let i = counted; i < start; i++) if (src.charCodeAt(i) === 10) line++;
    counted = Math.max(counted, start);
    if (draws(t)) {
      tokens.push(t);
      lines.push(line);
    }
    cursor = start + (t.raw?.length ?? 0);
  }
  return { tokens, lines };
}

const firstWord = (info: string | null | undefined) => (info ?? "").trim().split(/\s+/, 1)[0]?.toLowerCase();

/** Whether a fence's info string asks for a chart: its first word is `chart`, in any case. */
export function isChartInfo(info: string | null | undefined): boolean {
  return firstWord(info) === "chart";
}

/** Whether a fence's info string asks for a diagram: its first word is `mermaid`, in any case. */
export function isMermaidInfo(info: string | null | undefined): boolean {
  return firstWord(info) === "mermaid";
}

/** A block that is drawn rather than shown as code. */
const isDrawn = (info: string | null | undefined) => isChartInfo(info) || isMermaidInfo(info);

/**
 * Every fenced block's info string — what the highlighter has to load for.
 * A chart or a diagram is drawn, not highlighted, and is left out.
 */
export function codeInfos(tokens: Token[]): string[] {
  const infos: string[] = [];
  walkTokens(tokens, (t) => {
    if (t.type === "code" && !isDrawn((t as Tokens.Code).lang)) infos.push((t as Tokens.Code).lang ?? "");
  });
  return infos;
}

function hasFence(tokens: Token[], is: (info: string | undefined) => boolean): boolean {
  let found = false;
  walkTokens(tokens, (t) => {
    if (t.type === "code" && is((t as Tokens.Code).lang)) found = true;
  });
  return found;
}

/** Whether any block, however deep in a list or a quote, is a chart — what the chart renderer has to load for. */
export function hasChart(tokens: Token[]): boolean {
  return hasFence(tokens, isChartInfo);
}

/** Whether any block, however deep, is a diagram — what the diagram renderer has to load for. */
export function hasMermaid(tokens: Token[]): boolean {
  return hasFence(tokens, isMermaidInfo);
}

/** A chart block's source drawn as HTML: lib/chart.ts's drawChart, once it has loaded. */
export type DrawChart = (source: string) => string;

/** A mermaid block's source drawn as HTML: lib/mermaid.ts's drawMermaid, once it has loaded. */
export type DrawMermaid = (source: string) => string;

/**
 * Tick or clear the Nth task checkbox (document order) in already-lexed
 * blocks, so a later render — Shiki arriving, say — draws the box as the
 * reader left it rather than as the note was loaded. False when there is no
 * Nth task.
 */
export function setTaskChecked(tokens: Token[], n: number, checked: boolean): boolean {
  let count = 0;
  let found = false;
  walkTokens(tokens, (t) => {
    if (t.type !== "checkbox" || found) return;
    if (count++ === n) {
      (t as Tokens.Checkbox).checked = checked;
      found = true;
    }
  });
  return found;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

class NotesRenderer extends Renderer {
  constructor(
    private readonly nonce: string,
    private readonly highlight: Highlight | null,
    private readonly chart: DrawChart | null,
    private readonly mermaid: DrawMermaid | null,
  ) {
    super();
  }

  override code({ text, lang }: Tokens.Code): string {
    if (isDrawn(lang)) {
      // Drawn once its renderer has loaded; until then (or if it cannot
      // load) the block's source shows as it is — never highlighted.
      const draw = isChartInfo(lang) ? this.chart : this.mermaid;
      if (draw) return `${draw(text)}\n`;
      return `<pre><code>${escapeHtml(text.replace(/\n$/, ""))}</code></pre>\n`;
    }
    if (this.highlight) {
      // Shiki's classes travel on the <pre>; decorate() moves them to the
      // wrapper, where MDC's ProsePre put them.
      return `<pre class="shiki shiki-themes rose-pine-dawn rose-pine-moon github-light github-dark min-light min-dark"><code>${this.highlight(text, lang)}</code></pre>\n`;
    }
    // Not loaded yet (or failed): the same box, uncoloured.
    return `<pre><code>${escapeHtml(text.replace(/\n$/, ""))}</code></pre>\n`;
  }

  override heading(token: Tokens.Heading): string {
    const id = headingIds.get(token);
    // The fold marker is state, not content: never rendered.
    const inline = token.tokens.filter((t) => !(t.type === "html" && COLLAPSED_RE.test(t.raw)));
    const attr = id ? ` id="${escapeHtml(id)}"` : "";
    return `<h${token.depth}${attr}>${this.parser.parseInline(inline).trim()}</h${token.depth}>\n`;
  }

  // remark-gfm's markup for task lists: the list and its items carry classes
  // main.css styles (no bullet, a bigger box).
  override list(token: Tokens.List): string {
    const tag = token.ordered ? "ol" : "ul";
    const start = token.ordered && token.start !== "" && token.start !== 1 ? ` start="${token.start}"` : "";
    const cls = token.items.some((i) => i.task) ? ' class="contains-task-list"' : "";
    let body = "";
    for (const item of token.items) body += this.listitem(item);
    return `<${tag}${start}${cls}>\n${body}</${tag}>\n`;
  }

  override listitem(item: Tokens.ListItem): string {
    const cls = item.task ? ' class="task-list-item"' : "";
    return `<li${cls}>${this.parser.parse(item.tokens)}</li>\n`;
  }

  // An image on its way up is its words in a quiet box, not a broken picture.
  // A class is all it carries: a note's own HTML could only borrow the look.
  override image(token: Tokens.Image): string {
    if (!token.href.startsWith(UPLOADING)) return super.image(token);
    return `<span class="${UPLOADING_CLASS}">${escapeHtml(token.text)}</span>`;
  }

  // A placeholder only this render's sanitize keeps; decorate() turns it into
  // the <input>. Raw HTML cannot add a checkbox: inputs are forbidden.
  override checkbox({ checked }: Tokens.Checkbox): string {
    return `<span ${TASK_ATTR}="${this.nonce}:${checked ? 1 : 0}"></span> `;
  }
}

function makeNonce(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface RenderOptions {
  /** Shiki, once it has loaded; until then code blocks are plain. */
  highlight?: Highlight | null;
  /** The chart renderer, once it has loaded; until then a chart block shows its source. */
  chart?: DrawChart | null;
  /** The diagram renderer, once it has loaded; until then a mermaid block shows its source. */
  mermaid?: DrawMermaid | null;
  /** Task checkboxes can be ticked — the note view. The preview keeps them disabled. */
  interactiveTasks?: boolean;
}

/** Render lexed blocks to sanitized, decorated HTML for v-html. */
export function renderTokens(tokens: Token[], opts: RenderOptions = {}): string {
  if (!tokens.length) return "";
  const nonce = makeNonce();
  const renderer = new NotesRenderer(nonce, opts.highlight ?? null, opts.chart ?? null, opts.mermaid ?? null);
  let html: string;
  try {
    html = new Parser({ ...OPTIONS, renderer }).parse(tokens);
  } catch {
    html = `<p>${escapeHtml(tokens.map((t) => t.raw).join(""))}</p>`;
  }
  const fragment = sanitize(html, nonce);
  decorate(fragment, { nonce, interactiveTasks: !!opts.interactiveTasks });
  const host = document.createElement("div");
  host.append(fragment);
  return host.innerHTML;
}

/**
 * Each block rendered on its own inside `<div data-line="N">`, N the source
 * line it starts on: the editor's preview, which scrolls with the text by
 * those lines. The wrappers carry no box, so margins collapse through them
 * and the page reads as one render.
 */
export function renderTokensWithLines(
  tokens: Token[],
  lines: number[],
  opts: RenderOptions = {},
  cache?: BlockCache,
): string {
  return renderBlocks(tokens, lines, opts, cache)
    .map((b) => `<div data-line="${b.line}">${b.html}</div>`)
    .join("");
}

/** One rendered block of the preview: its HTML, its source line, and a key
 * that stays the same while the block does — what lets the preview replace
 * only the blocks an edit changed. */
export interface RenderedBlock {
  key: string;
  line: number;
  html: string;
}

export function renderBlocks(
  tokens: Token[],
  lines: number[],
  opts: RenderOptions = {},
  cache?: BlockCache,
): RenderedBlock[] {
  const seen = new Map<string, number>();
  return tokens.map((t, i) => {
    const html = renderBlock(t, opts, cache);
    // Two identical blocks are still two: the nth of them gets its own key.
    const base = `${headingIds.get(t) ?? ""}\u0000${t.raw}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: `${base}\u0000${n}\u0000${html.length}`, line: Math.trunc(lines[i] ?? 0), html };
  });
}

/**
 * Rendered blocks, kept from one render of a changing text to the next: the
 * editor's preview, where an edit changes one block and leaves the rest as
 * they were. Each is found again by its source, its heading id (numbering can
 * shift as headings come and go), and the highlighter, chart and diagram
 * renderers it was drawn with. One per preview; dropped with it.
 */
export type BlockCache = Map<string, string>;

// Past this many blocks the cache starts over: a long session's worth of
// edits, and well past any one note.
const BLOCK_CACHE_LIMIT = 5000;
// A number per highlighter, chart or diagram renderer, for the cache key: a
// block drawn before one of them loaded is drawn again once it has.
const rendererIds = new WeakMap<object, number>();
let nextRendererId = 1;

function rendererId(renderer: object | null | undefined): number {
  if (!renderer) return 0;
  let id = rendererIds.get(renderer);
  if (!id) rendererIds.set(renderer, (id = nextRendererId++));
  return id;
}

function renderBlock(token: Token, opts: RenderOptions, cache?: BlockCache): string {
  if (!cache || opts.interactiveTasks) return renderTokens([token], opts);
  const drawnBy = `${rendererId(opts.highlight)}.${rendererId(opts.chart)}.${rendererId(opts.mermaid)}`;
  const key = `${drawnBy}\u0000${headingIds.get(token) ?? ""}\u0000${token.raw}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const html = renderTokens([token], opts);
  if (cache.size >= BLOCK_CACHE_LIMIT) cache.clear();
  cache.set(key, html);
  return html;
}

/** Markdown source straight to HTML — the editor's preview. */
export function renderMarkdown(src: string, opts: RenderOptions = {}): string {
  return renderTokens(lexMarkdown(src), opts);
}
