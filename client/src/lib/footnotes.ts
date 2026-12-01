import { walkTokens, type Lexer, type Token, type TokenizerExtension, type Tokens } from "marked";

// Footnotes, as GitHub and Obsidian write them: `[^1]` or `[^name]` in the
// text, and `[^1]: the note's words` anywhere in the note, going on over the
// indented lines under it.
//
// A footnote's number is a fact about the whole note — the order in which
// the references first appear — while the note is drawn in slices: the view
// renders the lead and each heading section on its own (so sections fold),
// the editor's preview each block on its own (so an edit redraws one). So the
// numbers are worked out once, when the note is lexed (`numberFootnotes`,
// called by lib/markdown.ts), and kept beside the tokens, as heading ids are:
// a slice draws its references with the numbers the whole note gave them.
//
// The definitions are drawn in none of the slices. They stay among the
// blocks — a chart or a formula inside one still has its renderer loaded —
// and render as nothing where they stand; the list at the end of the note is
// drawn from them on its own (lib/markdown.ts's renderFootnotes).

/** `[^label]` in the text. */
export interface FootnoteRef extends Tokens.Generic {
  type: "footnoteRef";
  raw: string;
  /** The label as it is matched: in lower case. */
  label: string;
}

/** `[^label]: text`, with its text lexed as blocks. */
export interface FootnoteDef extends Tokens.Generic {
  type: "footnoteDef";
  raw: string;
  label: string;
  tokens: Token[];
}

// A label is anything but white space and brackets, as pandoc has it.
const LABEL = String.raw`\[\^([^\s[\]]+)\]`;
const DEF = new RegExp(String.raw`^ {0,3}${LABEL}:[ \t]*`);
// Not before a "(": `[^1](url)` is a link whose text happens to start with ^.
const REF = new RegExp(String.raw`^${LABEL}(?!\()`);
// Where a definition starts inside what would otherwise be a paragraph.
const DEF_INSIDE = new RegExp(String.raw`\n {0,3}${LABEL}:`);
// What a line that would carry a definition's paragraph on lazily may not
// start with: it begins a block of its own.
const STARTS_BLOCK = /^ {0,3}(?:\[[^\]]*\]:|#{1,6}(?:[ \t]|$)|>|[-*+][ \t]|\d{1,9}[.)][ \t]|`{3,}|~{3,}|\$\$|\||<[A-Za-z/!?]|(?:[-*_][ \t]*){3,}$)/;
const INDENTED = /^(?: {2,}|\t)/;

/** The matching form of a label: GitHub matches them case aside. */
const normalize = (label: string) => label.toLowerCase();

/** A continuation line's indent taken off, up to the four spaces a block nested in it would need. */
const dedent = (line: string) => line.replace(/^(?:\t| {1,4})/, "");

export const FOOTNOTE_DEF: TokenizerExtension = {
  name: "footnoteDef",
  level: "block",
  start(src) {
    const found = DEF_INSIDE.exec(src);
    return found ? found.index + 1 : undefined;
  },
  tokenizer(src): FootnoteDef | undefined {
    const head = DEF.exec(src);
    if (!head) return undefined;
    const lines = src.split("\n");
    const taken = definitionLength(lines, 0);
    const body = [lines[0]!.slice(head[0].length)];
    for (const line of lines.slice(1, taken)) body.push(INDENTED.test(line) ? dedent(line) : line);
    const raw = lines.slice(0, taken).join("\n") + (taken < lines.length ? "\n" : "");
    return { type: "footnoteDef", raw, label: normalize(head[1]!), tokens: lexBlocks(this.lexer, body.join("\n")) };
  },
};

/**
 * How many of `lines`, from `at`, the footnote definition that starts there
 * takes; 0 when none starts there. An indented line goes on with it, the
 * blank lines before one included — a second paragraph, a list, a code
 * block — and so does a line that carries its paragraph on lazily, as
 * GitHub reads one, unless it starts a block of its own.
 */
export function definitionLength(lines: readonly string[], at: number): number {
  if (!DEF.test(lines[at] ?? "")) return 0;
  let taken = 1;
  let blank = 0;
  for (let i = at + 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) blank++;
    else if (INDENTED.test(line) || (!blank && !STARTS_BLOCK.test(line))) {
      blank = 0;
      taken = i - at + 1;
    } else break;
  }
  return taken;
}

/** Text lexed as blocks of their own, paragraphs and all, as a quote lexes its lines. */
function lexBlocks(lexer: Lexer, text: string): Token[] {
  const top = lexer.state.top;
  lexer.state.top = true;
  try {
    return lexer.blockTokens(text, []);
  } finally {
    lexer.state.top = top;
  }
}

export const FOOTNOTE_REF: TokenizerExtension = {
  name: "footnoteRef",
  level: "inline",
  start(src) {
    const at = src.indexOf("[^");
    return at < 0 ? undefined : at;
  },
  tokenizer(src): FootnoteRef | undefined {
    // A link's text cannot hold another link.
    if (this.lexer.state.inLink) return undefined;
    const found = REF.exec(src);
    return found ? { type: "footnoteRef", raw: found[0], label: normalize(found[1]!) } : undefined;
  },
};

/** Which footnote a reference is to, and which of its references it is (1 for the first). */
export interface RefNumber {
  n: number;
  nth: number;
}

/** A definition's number, and how many references point to it. */
export interface DefNumber {
  n: number;
  refs: number;
}

const refNumbers = new WeakMap<Token, RefNumber>();
const defNumbers = new WeakMap<Token, DefNumber>();

/**
 * Number a lexed note's footnotes: in the order their references first
 * appear, then any that nothing refers to, in the order they are defined.
 * A reference to a label never defined gets no number and stays text; of two
 * definitions of one label, the first counts, as with link definitions.
 */
export function numberFootnotes(tokens: Token[]): void {
  const defs = new Map<string, FootnoteDef>();
  walkTokens(tokens, (t) => {
    if (t.type === "footnoteDef" && !defs.has((t as FootnoteDef).label)) defs.set((t as FootnoteDef).label, t as FootnoteDef);
  });
  if (!defs.size) return;
  const numbers = new Map<string, number>();
  const counts = new Map<string, number>();
  const numberOf = (label: string) => {
    let n = numbers.get(label);
    if (n === undefined) numbers.set(label, (n = numbers.size + 1));
    return n;
  };
  walkTokens(tokens, (t) => {
    if (t.type !== "footnoteRef" || !defs.has((t as FootnoteRef).label)) return;
    const label = (t as FootnoteRef).label;
    const nth = (counts.get(label) ?? 0) + 1;
    counts.set(label, nth);
    refNumbers.set(t, { n: numberOf(label), nth });
  });
  for (const [label, def] of defs) defNumbers.set(def, { n: numberOf(label), refs: counts.get(label) ?? 0 });
}

/** A reference's number; undefined for one to a footnote the note does not define. */
export function refNumber(token: Token): RefNumber | undefined {
  return refNumbers.get(token);
}

/** The note's footnotes, in number order, each with its number — what the list at its end shows. */
export function footnoteList(tokens: Token[]): (DefNumber & { def: FootnoteDef })[] {
  const list: (DefNumber & { def: FootnoteDef })[] = [];
  walkTokens(tokens, (t) => {
    const number = t.type === "footnoteDef" ? defNumbers.get(t) : undefined;
    if (number) list.push({ ...number, def: t as FootnoteDef });
  });
  return list.sort((a, b) => a.n - b.n);
}

/**
 * The numbers a block's references are drawn with — part of the preview's
 * cache key, so that a block keeps no number an edit elsewhere has changed.
 */
export function footnoteSignature(token: Token): string {
  let sig = "";
  walkTokens([token], (t) => {
    if (t.type !== "footnoteRef") return;
    const number = refNumbers.get(t);
    sig += number ? `${number.n}.${number.nth};` : "-;";
  });
  return sig;
}

// Ids are made of a scope and numbers only, never of a label — a note's
// words never become an id. The scope keeps two renders of footnotes apart
// on one page (the note and an editor's preview); lib/sanitize.ts knows the
// shape (FOOTNOTE_ID) and lets only the renderer give it.

/** The id of footnote n's entry in the list. */
export const footnoteId = (scope: string, n: number) => `fn-${scope}-${n}`;

/** The id of the nth reference to footnote n. */
export const footnoteRefId = (scope: string, n: number, nth: number) => `fnref-${scope}-${n}${nth > 1 ? `-${nth}` : ""}`;

let scopes = 0;

/** A scope of its own for the footnotes of one rendered note. */
export function newFootnoteScope(): string {
  return (++scopes).toString(36);
}
