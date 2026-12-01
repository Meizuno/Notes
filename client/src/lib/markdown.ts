import {
  Lexer,
  Marked,
  Parser,
  Renderer,
  walkTokens,
  type MarkedOptions,
  type RendererExtension,
  type Token,
  type Tokens,
} from "marked";

import { CALLOUT, CALLOUT_ICONS, CALLOUT_TYPES, calloutName, chevronIcon, type Callout } from "./callouts";
import {
  FOOTNOTE_DEF,
  FOOTNOTE_REF,
  footnoteId,
  footnoteList,
  footnoteRefId,
  footnoteSignature,
  numberFootnotes,
  refNumber,
  type FootnoteRef,
} from "./footnotes";
import type { Highlight } from "./highlight";
import { t } from "./i18n";
import { COLLAPSED_RE } from "./markdown-source";
import type { MathResult } from "./math";
import { isMathInfo, maskInlineMath, MATH_BLOCK, MATH_INLINE, type BlockMath, type InlineMath } from "./math-spec";
import { decorate, PROSE, UPLOADING, UPLOADING_CLASS } from "./prose";
import { FOOTNOTE_ATTR, sanitize, TASK_ATTR } from "./sanitize";

// Markdown → safe HTML, in the Nuxt app's look.
//
// MDC is Nuxt-only, so the note body is parsed with `marked` (GitHub-flavoured,
// as remark-gfm was) and rendered in three steps:
//   1. marked renders HTML, with a few renderer overrides: heading ids, the
//      GFM task-list classes, task checkboxes as placeholders the sanitizer
//      will only keep from this render, code blocks through Shiki, a
//      ```chart block drawn as a chart (lib/chart.ts), a ```mermaid block
//      drawn as a diagram (lib/mermaid.ts) — and three extensions of the
//      syntax: footnotes (lib/footnotes.ts), callouts (lib/callouts.ts) and
//      math (lib/math-spec.ts, drawn by KaTeX in lib/math.ts);
//   2. DOMPurify sanitizes all of it (lib/sanitize.ts) — a note's raw HTML
//      included;
//   3. the result is dressed as the prose components dressed it
//      (lib/prose.ts): classes, the code block's copy button, the grid table,
//      link targets, and the checkboxes put back.
//
// Lexing is separate from rendering so the note view can split the top-level
// blocks into heading sections (markdown-sections.ts) and render each slice on
// its own, which is how the folds work.

/** A renderer extension that hands its token to this render's NotesRenderer, which holds the render's state. */
const drawnBy = (name: string, draw: (renderer: NotesRenderer, token: Tokens.Generic) => string): RendererExtension => ({
  name,
  renderer(token) {
    return draw(this.parser.renderer as unknown as NotesRenderer, token);
  },
});

const OPTIONS: MarkedOptions = new Marked({
  gfm: true,
  // CommonMark line breaks, as remark: a single newline is a space, not <br>.
  breaks: false,
  // Emphasis does not look for its closing * or _ inside a formula.
  hooks: { emStrongMask: maskInlineMath },
  extensions: [
    FOOTNOTE_DEF,
    FOOTNOTE_REF,
    CALLOUT,
    MATH_BLOCK,
    MATH_INLINE,
    // A definition is drawn in the list at the end of the note (renderFootnotes), not where it stands.
    drawnBy("footnoteDef", () => ""),
    drawnBy("footnoteRef", (r, token) => r.footnoteRef(token as FootnoteRef)),
    drawnBy("callout", (r, token) => r.callout(token as Callout)),
    drawnBy("math", (r, token) => r.math(token as InlineMath)),
    drawnBy("mathBlock", (r, token) => r.mathBlock((token as BlockMath).text)),
  ],
}).defaults;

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
  numberFootnotes(tokens);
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

export { isMathInfo };

/** A block that is drawn rather than shown as code. */
const isDrawn = (info: string | null | undefined) => isChartInfo(info) || isMermaidInfo(info) || isMathInfo(info);

/**
 * Every fenced block's info string — what the highlighter has to load for.
 * A chart, a diagram or a formula is drawn, not highlighted, and is left out.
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

/**
 * Whether any block, however deep — a list, a quote, a callout, a footnote —
 * holds math: `$…$`, `$$…$$` or a ```math fence. What KaTeX has to load for.
 */
export function hasMath(tokens: Token[]): boolean {
  let found = false;
  walkTokens(tokens, (t) => {
    if (t.type === "math" || t.type === "mathBlock" || (t.type === "code" && isMathInfo((t as Tokens.Code).lang))) found = true;
  });
  return found;
}

/** A chart block's source drawn as HTML: lib/chart.ts's drawChart, once it has loaded. */
export type DrawChart = (source: string) => string;

/** A mermaid block's source drawn as HTML: lib/mermaid.ts's drawMermaid, once it has loaded. */
export type DrawMermaid = (source: string) => string;

/** A formula's TeX drawn as MathML: lib/math.ts's drawMath, once it has loaded. */
export type DrawMath = (tex: string, display: boolean) => MathResult;

/**
 * Tick or clear the Nth task checkbox (document order) in already-lexed
 * blocks, so a later render — Shiki arriving, say — draws the box as the
 * reader left it rather than as the note was loaded. False when there is no
 * Nth task.
 */
export function setTaskChecked(tokens: Token[], n: number, checked: boolean): boolean {
  let count = 0;
  let found = false;
  // A footnote's tasks are drawn in the list at the end, disabled, and are
  // not counted — nor are they by markdown-source's toggleNthTask.
  walkTokens(tokens.filter((t) => t.type !== "footnoteDef"), (t) => {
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
  private readonly highlight: Highlight | null;
  private readonly chart: DrawChart | null;
  private readonly mermaid: DrawMermaid | null;
  private readonly drawMath: DrawMath | null;
  private readonly scope: string;

  constructor(
    private readonly nonce: string,
    opts: RenderOptions,
  ) {
    super();
    this.highlight = opts.highlight ?? null;
    this.chart = opts.chart ?? null;
    this.mermaid = opts.mermaid ?? null;
    this.drawMath = opts.math ?? null;
    this.scope = opts.footnoteScope ?? DEFAULT_SCOPE;
  }

  override code({ text, lang }: Tokens.Code): string {
    if (isMathInfo(lang)) return this.mathBlock(text.replace(/\n$/, ""));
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

  // ── Footnotes ──────────────────────────────────────────────────────────
  // The ids are the scope's and the numbers' (lib/footnotes.ts), marked for
  // the sanitizer with this render's nonce and set by decorate().

  footnoteRef(token: FootnoteRef): string {
    const number = refNumber(token);
    // Never defined: the reference stays as it was written.
    if (!number) return escapeHtml(token.raw);
    const { n, nth } = number;
    const label = escapeHtml(t("footnotes.ref", { n }));
    const id = footnoteRefId(this.scope, n, nth);
    return (
      `<sup><a href="#${footnoteId(this.scope, n)}" class="${PROSE.footnoteLink}" ` +
      `${FOOTNOTE_ATTR}="${this.nonce}:${id}" aria-label="${label}">${n}</a></sup>`
    );
  }

  /** The list at the end of the note: each footnote's text, then a way back to each of its references. */
  footnotes(list: ReturnType<typeof footnoteList>): string {
    if (!list.length) return "";
    let items = "";
    for (const { def, n, refs } of list) {
      let back = "";
      for (let nth = 1; nth <= refs; nth++) {
        const label = escapeHtml(t("footnotes.back", { n: nth > 1 ? `${n}-${nth}` : n }));
        back +=
          ` <a href="#${footnoteRefId(this.scope, n, nth)}" class="${PROSE.footnoteBack}" ${FOOTNOTE_ATTR}="${this.nonce}:" ` +
          `aria-label="${label}">\u21a9\ufe0e${nth > 1 ? `<sup>${nth}</sup>` : ""}</a>`;
      }
      // The way back ends the last paragraph, as on GitHub; after anything
      // else, a list or a code block, it has a line of its own.
      const last = def.tokens.at(-1);
      const body =
        last?.type === "paragraph"
          ? `${this.parser.parse(def.tokens.slice(0, -1))}<p>${this.parser.parseInline((last as Tokens.Paragraph).tokens)}${back}</p>`
          : `${this.parser.parse(def.tokens)}${back ? `<p>${back.trim()}</p>` : ""}`;
      items += `<li class="${PROSE.footnote}" ${FOOTNOTE_ATTR}="${this.nonce}:${footnoteId(this.scope, n)}">${body}</li>\n`;
    }
    const title = escapeHtml(t("footnotes.title"));
    return `<section class="${PROSE.footnotes}"><div class="${PROSE.footnotesTitle}">${title}</div><ol class="${PROSE.footnotesList}">\n${items}</ol></section>\n`;
  }

  // ── Callouts ───────────────────────────────────────────────────────────

  callout(token: Callout): string {
    const [head, ...body] = token.tokens;
    const look = PROSE.calloutLook[token.kind];
    const names = Object.fromEntries(CALLOUT_TYPES.map((type) => [type, t(`callout.${type}`)])) as Record<
      Callout["kind"],
      string
    >;
    const title = head.tokens.length ? this.parser.parseInline(head.tokens) : escapeHtml(calloutName(token, names));
    const heading = `${CALLOUT_ICONS[token.kind]}<span>${title}</span>`;
    const inner = body.length ? `<div class="${PROSE.calloutBody}">${this.parser.parse(body)}</div>` : "";
    const box = `${PROSE.callout} ${look.box}`;
    if (!token.fold) return `<div class="${box}"><div class="${PROSE.calloutTitle} ${look.title}">${heading}</div>${inner}</div>\n`;
    // Foldable: a <details>, open or not as the marker said; the reader's
    // opening and closing it is not written back to the note.
    const open = token.fold === "+" ? " open" : "";
    const summary = `<summary class="${PROSE.calloutTitle} ${PROSE.calloutSummary} ${look.title}">${heading}${chevronIcon(PROSE.calloutChevron)}</summary>`;
    return `<details class="${box}"${open}>${summary}${inner}</details>\n`;
  }

  // ── Math ───────────────────────────────────────────────────────────────
  // Until KaTeX has loaded (or if it cannot), a formula shows its source:
  // inline as it was written, on its own lines as code.

  math(token: InlineMath): string {
    if (!this.drawMath) return escapeHtml(token.raw);
    const drawn = this.drawMath(token.text, token.display);
    if ("html" in drawn) return drawn.html;
    const why = escapeHtml(drawn.error ? `${t("math.error")}: ${drawn.error}` : t("math.error"));
    return `<span class="${PROSE.mathError}" title="${why}">${escapeHtml(token.raw)}</span>`;
  }

  mathBlock(tex: string): string {
    const source = `<pre><code>${escapeHtml(tex)}</code></pre>`;
    if (!this.drawMath) return `${source}\n`;
    const drawn = this.drawMath(tex, true);
    if ("html" in drawn) return `<div class="${PROSE.math}">${drawn.html}</div>\n`;
    // As a chart that cannot be drawn says so: why, above the source.
    const heading = `<div class="${PROSE.chartErrorHeading}">${CALLOUT_ICONS.warning}${escapeHtml(t("math.error"))}</div>`;
    const why = drawn.error ? `<div class="${PROSE.chartErrorText}">${escapeHtml(drawn.error)}</div>` : "";
    return `<div class="${PROSE.chartError}">${heading}${why}${source}</div>\n`;
  }
}

// The footnote scope of a render that was given none (lib/footnotes.ts).
const DEFAULT_SCOPE = "0";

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
  /** The formula renderer (KaTeX), once it has loaded; until then math shows its source. */
  math?: DrawMath | null;
  /**
   * What sets this render's footnote ids apart from another's on the same
   * page (lib/footnotes.ts newFootnoteScope): the note and an editor's
   * preview each have their own.
   */
  footnoteScope?: string;
  /** Task checkboxes can be ticked — the note view. The preview keeps them disabled. */
  interactiveTasks?: boolean;
}

/** Render lexed blocks to sanitized, decorated HTML for v-html. */
export function renderTokens(tokens: Token[], opts: RenderOptions = {}): string {
  if (!tokens.length) return "";
  const nonce = makeNonce();
  return finish(nonce, opts, (parser) => parser.parse(tokens), () => tokens.map((t) => t.raw).join(""));
}

/** Marked's output through the sanitizer and decorate(), as HTML for v-html. */
function finish(
  nonce: string,
  opts: RenderOptions,
  render: (parser: Parser) => string,
  source: () => string,
): string {
  const renderer = new NotesRenderer(nonce, opts);
  let html: string;
  try {
    html = render(new Parser({ ...OPTIONS, renderer }));
  } catch {
    html = `<p>${escapeHtml(source())}</p>`;
  }
  const fragment = sanitize(html, nonce);
  decorate(fragment, { nonce, interactiveTasks: !!opts.interactiveTasks });
  const host = document.createElement("div");
  host.append(fragment);
  return host.innerHTML;
}

/**
 * The note's footnotes as the list at its end, sanitized and decorated: ""
 * for a note without any. `tokens` is the whole note, as lexMarkdown gave it
 * — the list is the note's, however it is sliced to be drawn. Tasks in a
 * footnote are drawn, never ticked.
 */
export function renderFootnotes(tokens: Token[], opts: RenderOptions = {}): string {
  const list = footnoteList(tokens);
  if (!list.length) return "";
  const nonce = makeNonce();
  return finish(
    nonce,
    { ...opts, interactiveTasks: false },
    (parser) => (parser.renderer as unknown as NotesRenderer).footnotes(list),
    () => list.map(({ def }) => def.raw).join(""),
  );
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
  const blocks: RenderedBlock[] = [];
  let footnotesLine: number | null = null;
  tokens.forEach((t, i) => {
    // A footnote's definition draws nothing where it stands; the list of
    // them is the last block, at the line the first one is written on.
    if (t.type === "footnoteDef") {
      footnotesLine ??= Math.trunc(lines[i] ?? 0);
      return;
    }
    const html = renderBlock(t, opts, cache);
    // Two identical blocks are still two: the nth of them gets its own key.
    const base = `${headingIds.get(t) ?? ""}\u0000${t.raw}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    blocks.push({ key: `${base}\u0000${n}\u0000${html.length}`, line: Math.trunc(lines[i] ?? 0), html });
  });
  if (footnotesLine !== null) {
    const { key, html } = renderFootnotesBlock(tokens, opts, cache);
    if (html) blocks.push({ key: `\u0000footnotes\u0000${key}\u0000${html.length}`, line: footnotesLine, html });
  }
  return blocks;
}

/**
 * Rendered blocks, kept from one render of a changing text to the next: the
 * editor's preview, where an edit changes one block and leaves the rest as
 * they were. Each is found again by its source, its heading id (numbering can
 * shift as headings come and go), the numbers of its footnote references
 * (which shift as references come and go), and the highlighter, chart,
 * diagram and formula renderers it was drawn with. One per preview; dropped
 * with it.
 */
export type BlockCache = Map<string, string>;

// Past this many blocks the cache starts over: a long session's worth of
// edits, and well past any one note.
const BLOCK_CACHE_LIMIT = 5000;
// A number per highlighter, chart, diagram or formula renderer, for the cache
// key: a block drawn before one of them loaded is drawn again once it has.
const rendererIds = new WeakMap<object, number>();
let nextRendererId = 1;

function rendererId(renderer: object | null | undefined): number {
  if (!renderer) return 0;
  let id = rendererIds.get(renderer);
  if (!id) rendererIds.set(renderer, (id = nextRendererId++));
  return id;
}

/** What a block is drawn with: the renderers that had loaded, and the footnote scope its ids are in. */
function drawnWith(opts: RenderOptions): string {
  const renderers = [opts.highlight, opts.chart, opts.mermaid, opts.math].map(rendererId).join(".");
  return `${renderers}.${opts.footnoteScope ?? DEFAULT_SCOPE}`;
}

function cached(key: string, cache: BlockCache | undefined, render: () => string): string {
  const hit = cache?.get(key);
  if (hit !== undefined) return hit;
  const html = render();
  if (cache) {
    if (cache.size >= BLOCK_CACHE_LIMIT) cache.clear();
    cache.set(key, html);
  }
  return html;
}

function renderBlock(token: Token, opts: RenderOptions, cache?: BlockCache): string {
  if (!cache || opts.interactiveTasks) return renderTokens([token], opts);
  // A footnote's number is the whole note's: an edit above a block can
  // renumber its references while its own source stays the same.
  const key = `${drawnWith(opts)}\u0000${headingIds.get(token) ?? ""}\u0000${footnoteSignature(token)}\u0000${token.raw}`;
  return cached(key, cache, () => renderTokens([token], opts));
}

/** The footnotes' list for the preview, through the block cache, and the key it is kept by. */
function renderFootnotesBlock(tokens: Token[], opts: RenderOptions, cache?: BlockCache): { key: string; html: string } {
  const list = footnoteList(tokens);
  let key = `footnotes\u0000${drawnWith(opts)}`;
  for (const { def, n, refs } of list) key += `\u0000${n}.${refs}.${footnoteSignature(def)}\u0000${def.raw}`;
  return { key, html: cached(key, cache, () => renderFootnotes(tokens, opts)) };
}

/** Markdown source straight to HTML, footnotes and all — a note drawn whole, without folds. */
export function renderMarkdown(src: string, opts: RenderOptions = {}): string {
  const tokens = lexMarkdown(src);
  return renderTokens(tokens, opts) + renderFootnotes(tokens, opts);
}
