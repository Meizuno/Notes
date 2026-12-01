import { withBase } from "./base";
import { t } from "./i18n";
import { FOOTNOTE_ATTR, FOOTNOTE_ID, TASK_ATTR } from "./sanitize";

// How rendered markdown is dressed — the Nuxt app's components/prose/*.
//
// MDC drew every markdown element through a Prose component, and the app
// overrode most of them; each one was a tag with a fixed set of Tailwind
// classes. Here the markdown arrives as sanitized HTML, so the same classes are
// put on the same tags after sanitizing (`decorate`), and the few components
// that did more than add classes — the link, the code block with its copy
// button, the grid table — are rebuilt as DOM around the element. main.css
// then layers the Nord palette over all of it under `.prose`, exactly as it
// did over the components.
//
// Elements the app did not override kept Nuxt UI's prose look (em, thead,
// tbody, tr) or MDC's plain one (h5, h6); they are listed with those classes.

export const PROSE = {
  linkInternal:
    "[font-weight:var(--kb-link-weight)] text-(--kb-link) underline decoration-primary/35 underline-offset-[3px] hover:decoration-primary",
  linkExternal:
    "[font-weight:var(--kb-link-weight)] text-(--kb-link) underline decoration-dotted decoration-primary/45 underline-offset-[3px] hover:decoration-solid hover:decoration-primary",
  blockquote: "my-4 border-s-2 border-(--kb-quote-rule) ps-4 italic text-toned",
  code: "rounded-md bg-elevated px-1.5 py-0.5 font-mono text-[0.88em] text-highlighted",
  h1: "text-[1.6rem] leading-tight font-black tracking-tight mt-8 mb-2 text-highlighted",
  h2: "text-xl leading-snug font-extrabold tracking-tight mt-7 mb-2 text-highlighted",
  h3: "text-lg font-bold mt-5 mb-1.5 text-highlighted",
  h4: "text-base font-bold mt-4 mb-1 text-highlighted",
  hr: "my-8 border-t border-default",
  img: "my-4 rounded-(--radius-box) max-w-full",
  // An image still uploading in the editor (useImageUpload): its words in a
  // dashed box where the picture will be.
  uploading:
    "my-1 inline-flex items-center rounded-(--radius-box) border border-dashed border-accented bg-elevated/50 px-3 py-2 text-sm text-muted not-italic animate-pulse",
  li: "my-1 ps-1 leading-relaxed",
  // <mark>, and the link, marker and quote colours above, are the palette's
  // (main.css): a highlighter's wash or stroke, not the browser's #ff0.
  mark: "rounded-[3px] [background:var(--kb-mark)] text-(--kb-mark-fg) px-[0.2em]",
  ol: "my-3 ps-5 list-decimal marker:text-(--kb-marker) marker:font-bold",
  p: "my-3 leading-relaxed",
  strong: "font-bold text-highlighted",
  ul: "my-3 ps-5 list-disc marker:text-(--kb-marker)",
  // prose/pre.global.vue
  preWrap: "relative my-4 max-w-full min-w-0",
  copy: "kb-copy absolute right-2 top-2 z-10 inline-flex items-center justify-center rounded-(--radius-chip) bg-default/80 p-1.5 text-muted shadow-sm hover:text-highlighted",
  pre: "p-3 sm:p-4 text-sm leading-relaxed rounded-(--radius-box) border border-default bg-elevated/60 overflow-x-auto max-w-full min-w-0 whitespace-pre",
  // prose/table.global.vue, td, th — and Nuxt UI's thead / tr
  // prose-table-wrap: its scrolling, and the header row that stays in sight,
  // are main.css's and useStickyTables'.
  tableWrap: "prose-table-wrap my-4 rounded-(--radius-box) border border-default max-w-full min-w-0",
  table: "prose-grid-table text-sm",
  thead: "bg-muted",
  tr: "[&:first-child>th:first-child]:rounded-ss-(--radius-box) [&:first-child>th:last-child]:rounded-se-(--radius-box) [&:last-child>td:first-child]:rounded-es-(--radius-box) [&:last-child>td:last-child]:rounded-ee-(--radius-box)",
  th: "px-4 py-2.5 text-start text-xs font-extrabold uppercase tracking-wide text-muted bg-elevated border-b border-default whitespace-nowrap md:whitespace-normal",
  td: "px-4 py-2.5 align-top border-t border-default/60 tabular-nums whitespace-nowrap md:whitespace-normal",
  // lib/chart.ts: a ```chart block, drawn. The box is a code block's, without
  // its fill, so the marks' surface-coloured rings and gaps match what is
  // behind them.
  // not-italic: a chart inside a quote would take the quote's italics into
  // every axis label and legend.
  chart: "my-4 rounded-(--radius-box) border border-default px-3 pt-3 pb-2 sm:px-4 sm:pt-4 max-w-full min-w-0 not-italic",
  chartTitle: "mb-2 text-sm font-extrabold text-highlighted",
  // Axis text is drawn at 13 units of a 640-wide picture; below 440px it
  // would shrink past reading, so the picture scrolls instead, as a table does.
  chartScroll: "overflow-x-auto",
  chartSvg: "block h-auto w-full min-w-[440px] select-none",
  chartPie: "mx-auto block h-auto w-full max-w-[15rem] select-none",
  chartText: "fill-(--ui-text-muted)",
  chartGrid: "stroke-(--ui-border)",
  chartBaseline: "stroke-(--ui-border-accented)",
  chartRing: "stroke-(--ui-bg)",
  chartLegend: "mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted",
  chartLegendItem: "inline-flex items-center gap-1.5",
  chartSwatch: "inline-block size-2.5 shrink-0 rounded-full bg-current",
  chartLegendValue: "tabular-nums text-dimmed",
  chartData: "mt-1 text-xs text-muted [&>summary]:w-fit [&>summary]:cursor-pointer [&>summary]:py-1 [&>summary:hover]:text-highlighted",
  chartError: "my-4 rounded-(--radius-box) border border-error/30 bg-error/5 p-3 sm:p-4 text-sm not-italic *:last:mb-0",
  chartErrorHeading: "flex items-center gap-1.5 font-bold text-error",
  chartErrorText: "mt-1 text-default",
  // lib/mermaid.ts: a ```mermaid block, drawn — in the chart's box, with the
  // chart's title and its "Data" toggle (chart, chartTitle, chartScroll,
  // chartData). The picture is drawn at its natural size and only ever
  // scales down; how far down is set on the <svg> itself, from its width.
  diagramSvg: "mx-auto block h-auto max-w-full select-none",
  // A node, a participant, a note: main.css's --kb-diagram-tint, the app's
  // notice tint (bg-primary/8) made opaque. Fill and border are separate
  // classes, so that a note's own `fill:` or `stroke:` can stand in for
  // one of them alone. An activation bar is a step stronger.
  diagramNodeFill: "fill-(--kb-diagram-tint)",
  diagramNodeBorder: "stroke-(--kb-diagram-border)",
  diagramBarFill: "fill-(--kb-diagram-tint-strong)",
  // A node's words; a message's, a note's or a condition's; a link's label
  // and every small label, in the muted tone of a chart's axes.
  diagramText: "fill-(--ui-text-highlighted)",
  diagramBodyText: "fill-(--ui-text)",
  diagramMutedText: "fill-(--ui-text-muted)",
  // Links, messages and their heads in muted slate; a label sits on a patch
  // of the card's own colour where it crosses a line.
  diagramLine: "stroke-(--ui-text-muted)",
  diagramHead: "fill-(--ui-text-muted)",
  diagramHeadLine: "stroke-(--ui-text-muted)",
  diagramLabelBg: "fill-(--ui-bg)",
  // Subgraphs and a sequence's frames (loop, alt…): quiet, so the nodes and
  // messages lead. Their titles and keywords are a table header's label
  // (th: extra-bold, uppercase, tracking-wide, xs, muted), a keyword on a
  // chip of the header's bg-elevated.
  diagramGroupFill: "fill-(--ui-bg-elevated)/50",
  diagramGroupBorder: "stroke-(--ui-border)",
  diagramKeywordFill: "fill-(--ui-bg-elevated)",
  diagramLifeline: "stroke-(--ui-border-accented)",
  // A sequence's `rect`: the note's own colour, toned down on the dark card.
  diagramTint: "dark:opacity-40",
  // autonumber's badges: small primary circles, the number in inverted text.
  diagramNumber: "fill-(--ui-primary)",
  diagramNumberText: "fill-(--ui-text-inverted)",
  // A type this app does not draw yet: a notice (ApiTokens' look), not an error.
  diagramInfo: "my-4 rounded-(--radius-box) border border-primary/30 bg-primary/5 p-3 sm:p-4 text-sm not-italic *:last:mb-0",
  diagramInfoHeading: "flex items-center gap-1.5 font-bold text-primary",
  // Footnotes (lib/footnotes.ts). A reference is a small raised number; a
  // jump to one or to its entry leaves it clear of the sticky header. The
  // list sits under a rule at the end of the note, in the small print of a
  // table's header and the muted tone of a chart's axes.
  footnoteLink:
    "scroll-mt-[calc(var(--app-header)+1rem)] rounded-(--radius-chip) px-px font-bold text-primary no-underline underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary",
  footnotes: "mt-10 border-t border-default pt-4 text-sm text-toned not-italic",
  footnotesTitle: "mb-2 text-xs font-extrabold uppercase tracking-wide text-muted",
  // The <ol> is dressed as any other (PROSE.ol); its paragraphs sit closer.
  footnotesList: "[&_p]:my-1",
  footnote: "my-1 ps-1 leading-relaxed scroll-mt-[calc(var(--app-header)+1rem)]",
  footnoteBack:
    "ms-1 rounded-(--radius-chip) px-0.5 font-bold text-primary no-underline hover:underline focus-visible:outline-2 focus-visible:outline-primary",
  // Callouts (lib/callouts.ts): the notice and error boxes' tint
  // (diagramInfo, chartError) in each type's theme colour, with its icon and
  // title in that colour. The body is the note's own text, at its own size.
  // not-italic and text-default: a callout in a quote is not the quote's
  // voice, and neither is a chart inside it.
  callout: "kb-callout my-4 rounded-(--radius-box) border p-3 sm:px-4 text-default not-italic max-w-full min-w-0",
  // Bold words in a title are the title's colour, not a body's strong text.
  calloutTitle: "flex items-center gap-1.5 font-bold [&_strong]:text-inherit",
  calloutSummary: "cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden",
  // Turned up while the callout is open: main.css, .kb-callout-chevron.
  calloutChevron: "kb-callout-chevron ms-auto size-4 shrink-0 opacity-60 transition-transform",
  calloutBody: "[&>:first-child]:mt-2 [&>:last-child]:mb-0",
  calloutLook: {
    note: { box: "border-info/30 bg-info/5", title: "text-info" },
    tip: { box: "border-success/30 bg-success/5", title: "text-success" },
    important: { box: "border-primary/30 bg-primary/5", title: "text-primary" },
    warning: { box: "border-warning/30 bg-warning/5", title: "text-warning" },
    caution: { box: "border-error/30 bg-error/5", title: "text-error" },
  },
  // Math (lib/math.ts): a formula on lines of its own scrolls sideways when
  // it is wider than the column, as a code block does. A formula KaTeX
  // cannot read shows its source: in a paragraph, as code underlined in
  // the error colour, the reason on hover; on its own lines, in the chart's
  // error box (chartError, chartErrorHeading, chartErrorText).
  math: "my-4 max-w-full min-w-0 overflow-x-auto overflow-y-hidden py-1 not-italic",
  mathError:
    "font-mono text-[0.88em] text-error underline decoration-wavy decoration-error/50 underline-offset-[3px] cursor-help",
  // The series colours, in order: main.css's --kb-chart-1…6, the primary
  // violet first.
  chartSeries: [
    "text-(--kb-chart-1)",
    "text-(--kb-chart-2)",
    "text-(--kb-chart-3)",
    "text-(--kb-chart-4)",
    "text-(--kb-chart-5)",
    "text-(--kb-chart-6)",
  ],
} as const;

const BY_TAG: Record<string, string> = {
  BLOCKQUOTE: PROSE.blockquote,
  H1: PROSE.h1,
  H2: PROSE.h2,
  H3: PROSE.h3,
  H4: PROSE.h4,
  HR: PROSE.hr,
  IMG: PROSE.img,
  LI: PROSE.li,
  MARK: PROSE.mark,
  OL: PROSE.ol,
  P: PROSE.p,
  STRONG: PROSE.strong,
  UL: PROSE.ul,
  THEAD: PROSE.thead,
  TR: PROSE.tr,
  TH: PROSE.th,
  TD: PROSE.td,
};

/**
 * The address of an image still uploading (useImageUpload): its placeholder
 * in the text until the server answers. The renderer draws it as its words
 * in a span of this class, never as an <img>, so it is never fetched.
 */
export const UPLOADING = "uploading:";
export const UPLOADING_CLASS = "kb-uploading";

/** The route an internal link navigates to — set on the <a> by `decorate`. */
export const ROUTE_ATTR = "data-kb-route";

export type LinkKind = "internal" | "anchor" | "external" | "none";

/**
 * Which kind of link an href is. Internal is a root-absolute path of this app
 * ("/slug", "/new?title=x"); "//host" and "/\host" are not — a browser reads
 * both as another site. "#x" stays on the page. Everything else (http(s),
 * mailto, a relative "x/y") is external and opens in a new tab.
 */
export function linkKind(href: string | null): LinkKind {
  if (!href) return "none";
  if (/^\/(?![/\\])/.test(href)) return "internal";
  if (href.startsWith("#")) return "anchor";
  return "external";
}

// The copy / copied icons (lucide copy and check), inline as in
// prose/pre.global.vue so they need nothing from the icon bundle.
const COPY_ICONS =
  '<svg class="kb-copy-idle" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path></svg>' +
  '<svg class="kb-copy-done" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>';

function addClass(el: Element, classes: string) {
  el.classList.add(...classes.split(" "));
}

function decorateLink(a: HTMLAnchorElement) {
  const href = a.getAttribute("href");
  const kind = linkKind(href);
  a.removeAttribute(ROUTE_ATTR);
  if (kind === "internal" && href) {
    // The browser's address carries the base the app is served from; the
    // router is handed the bare path and adds the base itself.
    a.setAttribute("href", withBase(href));
    a.setAttribute(ROUTE_ATTR, href);
    a.removeAttribute("target");
    a.removeAttribute("rel");
    addClass(a, PROSE.linkInternal);
  } else if (kind === "anchor") {
    a.removeAttribute("target");
    addClass(a, PROSE.linkInternal);
  } else {
    // External — and an <a> whose href the sanitizer took away, which stays
    // an inert, styled anchor. The href is kept: the Nuxt app's prose/a
    // dropped it, so its external links opened nothing.
    if (kind === "external") {
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
    }
    addClass(a, PROSE.linkExternal);
  }
}

function decoratePre(pre: HTMLElement, doc: Document) {
  // Whatever classes the <pre> came with (Shiki's) belong to the wrapper, as
  // they did when MDC passed them through to ProsePre's root element.
  const wrap = doc.createElement("div");
  wrap.className = pre.className;
  addClass(wrap, PROSE.preWrap);
  pre.className = PROSE.pre;

  const button = doc.createElement("button");
  button.type = "button";
  button.className = PROSE.copy;
  button.setAttribute("aria-label", t("code.copy"));
  button.setAttribute("title", t("code.copy"));
  button.setAttribute("data-kb-copy", "");
  button.innerHTML = COPY_ICONS;

  pre.replaceWith(wrap);
  wrap.append(button, pre);
}

function decorateTable(table: HTMLTableElement, doc: Document) {
  const wrap = doc.createElement("div");
  addClass(wrap, PROSE.tableWrap);
  addClass(table, PROSE.table);
  table.setAttribute("role", "table");
  // The column count the grid needs, from the first row — prose/table counted
  // it on mount; a rendered table's shape is known now.
  const firstRow = table.querySelector("tr");
  table.style.setProperty("--prose-cols", String(firstRow ? firstRow.children.length : 1));
  table.replaceWith(wrap);
  wrap.append(table);
}

function taskBox(placeholder: Element, nonce: string, interactive: boolean, doc: Document) {
  const value = placeholder.getAttribute(TASK_ATTR) ?? "";
  if (!nonce || !value.startsWith(`${nonce}:`)) {
    placeholder.remove();
    return;
  }
  const input = doc.createElement("input");
  input.type = "checkbox";
  if (value.endsWith(":1")) {
    input.checked = true;
    input.setAttribute("checked", "");
  }
  // GFM renders task boxes disabled; the note view strips that so they toggle
  // (NoteContent's enableCheckboxes), the editor's preview keeps it.
  if (!interactive) input.setAttribute("disabled", "");
  placeholder.replaceWith(input);
}

export interface DecorateOptions {
  /** The nonce the renderer stamped on its own task placeholders. */
  nonce: string;
  /** Task checkboxes can be ticked (the note view) or are inert (preview). */
  interactiveTasks: boolean;
}

/**
 * A footnote's reference, back-link or list entry, as the renderer marked it:
 * given the id it was marked with, if any. Its look is the renderer's own —
 * a footnote link is not dressed as a link to read.
 */
function footnoteMark(el: Element, nonce: string) {
  const value = el.getAttribute(FOOTNOTE_ATTR) ?? "";
  el.removeAttribute(FOOTNOTE_ATTR);
  if (!nonce || !value.startsWith(`${nonce}:`)) return;
  const id = value.slice(nonce.length + 1);
  if (FOOTNOTE_ID.test(id)) el.id = id;
}

/** Dress a sanitized fragment as the prose components did, in place. */
export function decorate(root: DocumentFragment, opts: DecorateOptions): void {
  const doc = root.ownerDocument;
  // A snapshot: wrapping a table or a <pre> moves it, and a live walk would
  // visit it twice.
  for (const el of Array.from(root.querySelectorAll("*"))) {
    const tag = el.tagName;
    if (el.hasAttribute(FOOTNOTE_ATTR)) footnoteMark(el, opts.nonce);
    else if (tag === "A") decorateLink(el as HTMLAnchorElement);
    else if (tag === "PRE") decoratePre(el as HTMLElement, doc);
    else if (tag === "TABLE") decorateTable(el as HTMLTableElement, doc);
    else if (tag === "CODE") {
      // Inline code only: the <code> inside a block is MDC's `__ignoreMap`
      // plain element, styled by the <pre> around it.
      if (!el.closest("pre")) addClass(el, PROSE.code);
    } else if (tag === "SPAN" && el.hasAttribute(TASK_ATTR)) {
      taskBox(el, opts.nonce, opts.interactiveTasks, doc);
    } else if (tag === "SPAN" && el.classList.contains(UPLOADING_CLASS)) {
      addClass(el, PROSE.uploading);
    } else {
      const classes = BY_TAG[tag];
      if (classes) addClass(el, classes);
      // MDC's ProseImg: a root-absolute image is served under the app's base.
      if (tag === "IMG") {
        const src = el.getAttribute("src");
        if (src && /^\/(?![/\\])/.test(src)) el.setAttribute("src", withBase(src));
      }
    }
  }
}

// ── Behaviour, delegated from the element the HTML is rendered into ─────────

const copiedTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

async function copyCode(button: HTMLElement) {
  const code = button.parentElement?.querySelector("pre")?.textContent ?? "";
  try {
    await navigator.clipboard.writeText(code);
  } catch {
    // Clipboard unavailable (insecure context / denied) — no-op, as before.
    return;
  }
  button.classList.add("is-copied");
  button.setAttribute("aria-label", t("code.copied"));
  button.setAttribute("title", t("code.copied"));
  const previous = copiedTimers.get(button);
  if (previous) clearTimeout(previous);
  copiedTimers.set(
    button,
    setTimeout(() => {
      button.classList.remove("is-copied");
      button.setAttribute("aria-label", t("code.copy"));
      button.setAttribute("title", t("code.copy"));
    }, 1500),
  );
}

/**
 * Where a click on a footnote's reference or back-link goes: the entry or the
 * reference it points to, inside `root`. Null for any other click, and for a
 * click the browser should have (a modifier, another button) — that one
 * opens the link as any other.
 */
export function footnoteTarget(e: MouseEvent, root: HTMLElement | null): HTMLElement | null {
  const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href^="#fn"]') : null;
  if (!link || !root?.contains(link)) return null;
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const id = link.getAttribute("href")!.slice(1);
  if (!FOOTNOTE_ID.test(id)) return null;
  const target = root.ownerDocument.getElementById(id);
  return target && root.contains(target) ? target : null;
}

/** What a jump to a footnote leaves the focus on: the reference itself, or an entry's first way back. */
export function footnoteFocus(target: HTMLElement): HTMLElement | null {
  if (target.tagName === "A") return target;
  return target.querySelector<HTMLElement>('a[href^="#fnref"]');
}

/**
 * A click inside rendered markdown: the copy button copies, an internal link
 * navigates in the app (unless a modifier or another button asks for the
 * browser's own behaviour — a new tab, a download). Everything else is left to
 * the browser: external links open their new tab, anchors scroll.
 */
export function handleProseClick(e: MouseEvent, navigate: (path: string) => void): void {
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return;

  const copy = target.closest<HTMLElement>("[data-kb-copy]");
  if (copy) {
    e.preventDefault();
    void copyCode(copy);
    return;
  }

  const link = target.closest<HTMLAnchorElement>(`a[${ROUTE_ATTR}]`);
  if (!link) return;
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(link.getAttribute(ROUTE_ATTR) ?? "/");
}
