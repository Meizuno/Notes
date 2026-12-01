import { walkTokens, type Token } from "marked";

import { headingAnchor, headingText, lexMarkdown } from "./markdown";

// The editor's `[[` link suggestions, as pure text: whether the caret is in a
// `[[…` being typed, what the link it becomes says, and the edit that puts it
// there. Typing `[[` is only a way to find the note: what lands in the text
// is a standard Markdown link, `[Title](/slug)`, which the backlinks, the
// crawlers and MCP already read (server vault/links.py). `[[Title#` goes on
// to the note's headings, and links to one as `/slug#anchor`, the anchor
// being the one the note's heading renders with (lib/markdown.ts).
//
// useLinkSuggest drives it in the textarea; nothing here touches the DOM.

/** A `[[…` the caret is in. */
export interface LinkTrigger {
  /** Where the `[[` starts. */
  start: number;
  /** The caret: what is typed runs from start + 2 to here. */
  end: number;
  /** The note's title as typed so far. */
  query: string;
  /** What is typed after a `#`, looking for a heading in that note; null
   *  without one. */
  heading: string | null;
}

/** A heading of a note, as a link to it names it. */
export interface NoteHeading {
  text: string;
  anchor: string;
  depth: number;
}

/** Replace text[from, to) with `insert`, and leave the caret at `caret`. */
export interface Replacement {
  from: number;
  to: number;
  insert: string;
  caret: number;
}

/** Past this many characters a `[[` is text somebody left, not a search. */
const MAX_TYPED = 80;

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Whether `lineStart` is inside a fenced code block, by the fences above. */
function inFence(text: string, lineStart: number): boolean {
  let open: { mark: string; length: number } | null = null;
  for (const line of text.slice(0, lineStart).split("\n")) {
    const fence = FENCE.exec(line);
    if (!fence) continue;
    const mark = fence[1]!;
    if (!open) {
      // A backtick fence's info string may not hold a backtick.
      if (mark[0] === "`" && fence[2]!.includes("`")) continue;
      open = { mark: mark[0]!, length: mark.length };
    } else if (mark[0] === open.mark && mark.length >= open.length && !fence[2]!.trim()) {
      open = null;
    }
  }
  return open !== null;
}

/** Whether the end of `line` is inside a code span: an unclosed run of backticks. */
function inCodeSpan(line: string): boolean {
  const runs = line.match(/`+/g) ?? [];
  const open: string[] = [];
  for (const run of runs) {
    if (open[open.length - 1] === run) open.pop();
    else if (!open.length) open.push(run);
  }
  return open.length > 0;
}

/**
 * The `[[…` the caret is at the end of, if it is in one: on the caret's
 * line, not closed, not in code, and not longer than a title is typed.
 */
export function findTrigger(text: string, caret: number): LinkTrigger | null {
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const before = text.slice(lineStart, caret);
  const open = before.lastIndexOf("[[");
  if (open < 0) return null;
  const typed = before.slice(open + 2);
  if (typed.length > MAX_TYPED || /[[\]]/.test(typed)) return null;
  if (inFence(text, lineStart) || inCodeSpan(before.slice(0, open))) return null;
  const hash = typed.indexOf("#");
  return {
    start: lineStart + open,
    end: caret,
    query: (hash < 0 ? typed : typed.slice(0, hash)).trim(),
    heading: hash < 0 ? null : typed.slice(hash + 1).trim(),
  };
}

/** A link's words as Markdown reads them literally. */
export function escapeLinkText(text: string): string {
  return text.replace(/[\\[\]*_`<]/g, "\\$&");
}

/** The link a chosen note — or a heading of it — becomes. */
export function linkMarkdown(note: { title: string; slug: string }, heading?: NoteHeading | null): string {
  if (!heading) return `[${escapeLinkText(note.title)}](/${note.slug})`;
  return `[${escapeLinkText(`${note.title} › ${heading.text}`)}](/${note.slug}#${heading.anchor})`;
}

/** The `[[…` replaced by `markdown`, a `]]` typed ahead of the caret with
 *  it; the caret after the link. */
export function linkReplacement(text: string, trigger: LinkTrigger, markdown: string): Replacement {
  const to = text.startsWith("]]", trigger.end) ? trigger.end + 2 : trigger.end;
  return { from: trigger.start, to, insert: markdown, caret: trigger.start + markdown.length };
}

/** A replacement applied to the text, for the fallback and the tests. */
export function applyReplacement(text: string, r: Replacement): string {
  return text.slice(0, r.from) + r.insert + text.slice(r.to);
}

/**
 * A note's headings, in order, each with the anchor it renders with — the
 * same lexing, so the same anchors, a second "Notes" as `notes-1` included.
 */
export function noteHeadings(content: string): NoteHeading[] {
  const found: NoteHeading[] = [];
  walkTokens(lexMarkdown(content), (token: Token) => {
    if (token.type !== "heading") return;
    const anchor = headingAnchor(token);
    const text = headingText(token);
    if (anchor && text) found.push({ text, anchor, depth: (token as { depth: number }).depth });
  });
  return found;
}
