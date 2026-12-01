import type { Lexer, Token, TokenizerExtension, Tokens } from "marked";

// Callouts: a quote that opens with `[!TYPE]` is drawn as a box of its own.
//
//   > [!NOTE]                    GitHub's alerts: NOTE, TIP, IMPORTANT,
//   > Worth knowing.             WARNING and CAUTION, in any case.
//
//   > [!tip] A title of its own  Obsidian's: words after the marker are the
//   > …                          box's title,
//
//   > [!warning]- Folded         and a fold — `-` folded, `+` open — draws it
//   > …                          as a <details>.
//
// A type the app does not know is drawn as a NOTE, its own word as the
// title. The body is any Markdown: lists, code, a chart, another callout.
//
// The quote is read by marked's own blockquote rules (lazy lines included);
// its first line is the marker, and what is under it is lexed again as the
// callout's body.

/** The types a callout is drawn as. server/notes/shared/callouts.py holds the same list (a test reads this one). */
export const CALLOUT_TYPES = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutType = (typeof CALLOUT_TYPES)[number];

/** A callout: tokens[0] is its title (its inline tokens, none for the type's own name), the rest its body. */
export interface Callout extends Tokens.Generic {
  type: "callout";
  raw: string;
  /** How it is drawn: a type of CALLOUT_TYPES, NOTE for any other. */
  kind: CalloutType;
  /** The type as written, in lower case. */
  name: string;
  /** "" not foldable, "-" folded, "+" foldable and open. */
  fold: "" | "-" | "+";
  tokens: [CalloutTitle, ...Token[]];
}

export interface CalloutTitle extends Tokens.Generic {
  type: "calloutTitle";
  raw: string;
  text: string;
  tokens: Token[];
}

/** `[!type]`, its fold sign, and the words after it (the title), at the start of a quote. */
export const CALLOUT_MARKER = /^ {0,3}>[ \t]*\[!([A-Za-z][\w-]*)\]([+-]?)(?=[ \t]|\n|$)[ \t]*([^\n]*)/;

export function calloutKind(name: string): CalloutType {
  const lower = name.toLowerCase();
  return (CALLOUT_TYPES as readonly string[]).includes(lower) ? (lower as CalloutType) : "note";
}

export const CALLOUT: TokenizerExtension = {
  name: "callout",
  level: "block",
  tokenizer(src): Callout | undefined {
    const marker = CALLOUT_MARKER.exec(src);
    if (!marker) return undefined;
    // The whole quote, as marked reads one, lazy continuation lines and all.
    const quote = this.lexer.options.tokenizer?.blockquote(src);
    if (!quote) return undefined;
    const newline = quote.text.indexOf("\n");
    const body = newline < 0 ? "" : quote.text.slice(newline + 1);
    const title = marker[3]!.trim();
    const name = marker[1]!.toLowerCase();
    return {
      type: "callout",
      raw: quote.raw,
      kind: calloutKind(name),
      name,
      fold: marker[2] as Callout["fold"],
      tokens: [
        { type: "calloutTitle", raw: title, text: title, tokens: title ? this.lexer.inline(title) : [] },
        ...quoteBlocks(this.lexer, body),
      ],
    };
  },
};

/** The body's lines lexed as the inside of a quote. */
function quoteBlocks(lexer: Lexer, text: string): Token[] {
  const { top, inBlockquote } = lexer.state;
  lexer.state.top = true;
  lexer.state.inBlockquote = true;
  try {
    return lexer.blockTokens(text, []);
  } finally {
    lexer.state.top = top;
    lexer.state.inBlockquote = inBlockquote;
  }
}

/** The title a callout without one of its own is given: its type's name, or the word it was written with. */
export function calloutName(token: Callout, names: Record<CalloutType, string>): string {
  if ((CALLOUT_TYPES as readonly string[]).includes(token.name)) return names[token.kind];
  return token.name.charAt(0).toUpperCase() + token.name.slice(1).replace(/[-_]+/g, " ");
}

// lucide's icons, inline as the copy button's are, so they need nothing from
// the icon bundle: info, lightbulb, message-square-warning, triangle-alert
// and octagon-alert — GitHub's octicons for the five, in lucide's hand.
const svg = (d: string, cls = "size-4 shrink-0") =>
  `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"></path></svg>`;

export const CALLOUT_ICONS: Record<CalloutType, string> = {
  note: svg("M22 12a10 10 0 1 1-20 0a10 10 0 0 1 20 0M12 16v-4m0-4h.01"),
  tip: svg("M15 14c.2-1 .7-1.7 1.5-2.5c1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5c.7.7 1.3 1.5 1.5 2.5m0 4h6m-5 4h4"),
  important: svg(
    "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zm-10-2h.01M12 7v4",
  ),
  warning: svg("m21.73 18l-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3M12 9v4m0 4h.01"),
  caution: svg(
    "M12 16h.01M12 8v4m3.312-10a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z",
  ),
};

/** lucide's chevron-down, turned up while the callout is open (PROSE.calloutChevron). */
export const chevronIcon = (cls: string) => svg("m6 9l6 6l6-6", cls);
