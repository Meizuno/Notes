import type { TokenizerExtension, Tokens } from "marked";

// Where a note has math, by pandoc's rules — the reading, not the drawing,
// which is lib/math.ts's (KaTeX, loaded only for a note that has math).
//
//   $…$         inline. The opening $ is not followed by white space; the
//               closing $ is not preceded by white space and not followed by
//               a digit. So "it costs $5 and $10" and "$5–$10" stay text.
//   $$…$$       display: on lines of its own, as a block, or inside a
//               paragraph, where it still breaks the line.
//   ```math     a fenced block, display (lib/markdown.ts isMathInfo).
//   \$          a dollar, never a delimiter (marked's own escape).
//
// Code blocks are lexed before any of this, and a code span is never part
// of a formula: a backtick between two dollars means they are not math
// ("$10, or `$x$`"), so math never starts or ends inside code.

/** `$…$` or `$$…$$` inside a paragraph. */
export interface InlineMath extends Tokens.Generic {
  type: "math";
  raw: string;
  text: string;
  display: boolean;
}

/** `$$` lines: a formula on lines of its own. */
export interface BlockMath extends Tokens.Generic {
  type: "mathBlock";
  raw: string;
  text: string;
}

const SPACE = /\s/;
const DIGIT = /\d/;

/**
 * The math `src` opens with, if it opens with math: its source as written,
 * its TeX, and whether it is display math. Null for a dollar that is just a
 * dollar.
 */
export function readInlineMath(src: string): { raw: string; tex: string; display: boolean } | null {
  if (src[0] !== "$") return null;
  if (src[1] === "$") {
    for (let i = 2; i < src.length; i++) {
      if (src[i] === "\\") i++;
      else if (src[i] === "`") return null;
      else if (src[i] === "$" && src[i + 1] === "$") {
        const tex = src.slice(2, i);
        return tex.trim() ? { raw: src.slice(0, i + 2), tex, display: true } : null;
      }
    }
    return null;
  }
  if (src.length < 2 || SPACE.test(src[1]!)) return null;
  for (let i = 1; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
      continue;
    }
    if (src[i] === "`") return null;
    if (src[i] !== "$") continue;
    // The first dollar after the opening one closes it, or nothing does —
    // as in pandoc, a later one is not looked for.
    if (SPACE.test(src[i - 1]!) || DIGIT.test(src[i + 1] ?? "")) return null;
    return { raw: src.slice(0, i + 1), tex: src.slice(1, i), display: false };
  }
  return null;
}

export const MATH_INLINE: TokenizerExtension = {
  name: "math",
  level: "inline",
  start(src) {
    const at = src.indexOf("$");
    return at < 0 ? undefined : at;
  },
  tokenizer(src): InlineMath | undefined {
    const found = readInlineMath(src);
    return found ? { type: "math", raw: found.raw, text: found.tex, display: found.display } : undefined;
  },
};

const OPEN = /^ {0,3}\$\$/;
const OPEN_INSIDE = /\n {0,3}\$\$/;

/**
 * `$$` lines. The formula may share its lines with the dollars
 * (`$$ x^2 $$`, `$$ x\n= 1 $$`), but not with a blank line, and the closing
 * `$$` ends its line. A first line with a `$$` inside it, not at its end, is a
 * paragraph's display math instead.
 */
export const MATH_BLOCK: TokenizerExtension = {
  name: "mathBlock",
  level: "block",
  start(src) {
    const found = OPEN_INSIDE.exec(src);
    return found ? found.index + 1 : undefined;
  },
  tokenizer(src): BlockMath | undefined {
    const open = OPEN.exec(src);
    if (!open) return undefined;
    const lines = src.split("\n");
    const first = lines[0]!.slice(open[0].length).trimEnd();
    const close = (end: number, tex: string): BlockMath | undefined => {
      if (!tex.trim()) return undefined;
      const raw = lines.slice(0, end + 1).join("\n") + (end + 1 < lines.length ? "\n" : "");
      return { type: "mathBlock", raw, text: tex.trim() };
    };
    if (first.endsWith("$$")) return close(0, first.slice(0, -2));
    if (first.includes("$$")) return undefined;
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]!.trimEnd();
      if (!line.trim()) return undefined;
      if (line.endsWith("$$")) return close(i, [first, ...lines.slice(1, i), line.slice(0, -2)].join("\n"));
    }
    return undefined;
  },
};

/** Whether a fence's info string asks for a formula: its first word is `math`, in any case. */
export function isMathInfo(info: string | null | undefined): boolean {
  return (info ?? "").trim().split(/\s+/, 1)[0]?.toLowerCase() === "math";
}

/**
 * The text with its inline math masked, length kept — marked's emStrongMask
 * hook. Emphasis looks for its closing `*` or `_` in the masked text, so an
 * `_` inside `$x_i$` is not taken for one.
 */
export function maskInlineMath(src: string): string {
  if (!src.includes("$")) return src;
  let out = "";
  let i = 0;
  while (i < src.length) {
    const at = src.indexOf("$", i);
    if (at < 0) break;
    if (at > 0 && src[at - 1] === "\\") {
      out += src.slice(i, at + 1);
      i = at + 1;
      continue;
    }
    const found = readInlineMath(src.slice(at));
    if (!found) {
      out += src.slice(i, at + 1);
      i = at + 1;
      continue;
    }
    out += src.slice(i, at) + "$" + "a".repeat(found.raw.length - 2) + "$";
    i = at + found.raw.length;
  }
  return out + src.slice(i);
}
