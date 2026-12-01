// Finding a note by its title as somebody types it: the `[[` list in the
// editor and the quick switcher's notes. The title's start first, then the
// start of one of its words, then anywhere in it, then a fuzzy match — the
// letters in order with gaps between — so "evsrc" still finds "Event
// Sourcing". Case and accents aside: "cestina" finds "Čeština".
//
// Pure: no DOM, no state. The matched letters come back as positions, so a
// list can mark them as text, never as HTML.

/** How well a title answers what was typed, and which of its letters did. */
export interface TitleMatch {
  /** Higher is better; 0 for an empty query, which every title answers. */
  score: number;
  /** The matched letters, as indexes into `Array.from(title)` — code points. */
  hits: number[];
}

/** A run of a title, matched or not — what a list draws, as text. */
export interface Run {
  text: string;
  hit: boolean;
}

const EXACT = 1000;
const PREFIX = 900;
const WORD_PREFIX = 700;
const ALL_WORDS = 600;
const INSIDE = 500;
const FUZZY = 300;

/** One letter as a search sees it: lower case, its accents dropped. */
function foldChar(char: string): string {
  return char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** A text as a search sees it, one entry per code point of the original —
 *  so a position in the folded text is a position in the title. */
function foldChars(text: string): string[] {
  return Array.from(text, foldChar);
}

/** A text folded whole: what two texts are compared by. */
export function fold(text: string): string {
  return foldChars(text).join("");
}

const isWordChar = (char: string | undefined) => !!char && /[\p{L}\p{N}]/u.test(char);

/** Where each of the title's words starts, by code point. */
function wordStarts(chars: string[]): number[] {
  const starts: number[] = [];
  chars.forEach((char, i) => {
    if (isWordChar(char) && !isWordChar(chars[i - 1])) starts.push(i);
  });
  return starts;
}

/** The code points of `chars` from `at` that spell `needle`, if they do. */
function spells(chars: string[], at: number, needle: string[]): boolean {
  return needle.every((char, i) => chars[at + i] === char);
}

const range = (from: number, length: number) => Array.from({ length }, (_, i) => from + i);

/** The letters at which `needle` is spelled in order, gaps allowed; null
 *  when they are not all there. `toStarts`: a letter that starts a word a
 *  little further on is taken over the same letter inside one ("evsrc" is
 *  E·v·S·o·u·r·c, not E·v·e·n·t·S…). */
function spellOut(chars: string[], needle: string[], starts: Set<number>, toStarts: boolean): number[] | null {
  const hits: number[] = [];
  let at = 0;
  for (const char of needle) {
    if (char === " ") continue;
    let first = -1;
    let start = -1;
    for (let i = at; i < chars.length; i++) {
      if (chars[i] !== char) continue;
      if (first < 0) first = i;
      if (!toStarts || starts.has(i)) {
        start = i;
        break;
      }
    }
    if (first < 0) return null;
    const pick = start >= 0 && start - first < 12 ? start : first;
    hits.push(pick);
    at = pick + 1;
  }
  return hits;
}

/** The letters in order, the starts of words preferred, as a score;
 *  null when they are not all there. */
function fuzzy(chars: string[], needle: string[], starts: Set<number>): TitleMatch | null {
  // Jumping to a word's start can leave too little title for the rest of
  // the letters; then the plain, earliest spelling is the answer.
  const hits = spellOut(chars, needle, starts, true) ?? spellOut(chars, needle, starts, false);
  if (!hits?.length) return null;
  const spread = hits[hits.length - 1]! - hits[0]!;
  const gaps = spread + 1 - hits.length;
  const onStarts = hits.filter((i) => starts.has(i)).length;
  return { score: Math.max(1, FUZZY + onStarts * 10 - gaps - hits[0]!), hits };
}

/** How well `title` answers `query`; null when it does not at all. */
export function matchTitle(title: string, query: string): TitleMatch | null {
  const needle = foldChars(query.trim().replace(/\s+/g, " "));
  if (!needle.length) return { score: 0, hits: [] };
  const chars = foldChars(title);
  const text = chars.join("");
  const wanted = needle.join("");
  // A shorter title is the closer answer to the same prefix.
  const extra = Math.min(99, chars.length - needle.length);

  if (text === wanted) return { score: EXACT, hits: range(0, chars.length) };
  if (spells(chars, 0, needle)) return { score: PREFIX - extra, hits: range(0, needle.length) };

  const starts = wordStarts(chars);
  const word = starts.findIndex((at) => spells(chars, at, needle));
  if (word >= 0) return { score: WORD_PREFIX - word * 10 - extra, hits: range(starts[word]!, needle.length) };

  // Several words typed: each the start of one of the title's words, in any
  // order ("sourcing event").
  const words = wanted.split(" ").filter(Boolean);
  if (words.length > 1) {
    const hits: number[] = [];
    const all = words.every((w) => {
      const at = starts.find((s) => spells(chars, s, Array.from(w)));
      if (at === undefined) return false;
      hits.push(...range(at, Array.from(w).length));
      return true;
    });
    if (all) return { score: ALL_WORDS - extra, hits: [...new Set(hits)].sort((a, b) => a - b) };
  }

  for (let at = 1; at + needle.length <= chars.length; at++) {
    if (spells(chars, at, needle)) return { score: INSIDE - at, hits: range(at, needle.length) };
  }
  return fuzzy(chars, needle, new Set(starts));
}

export interface Ranked<T> extends TitleMatch {
  item: T;
}

/**
 * The items whose title answers `query`, best first: by score, then the
 * shorter title, then alphabetically. An empty query keeps every item, in
 * the order given.
 */
export function rankByTitle<T extends { title: string }>(items: readonly T[], query: string, limit = Infinity): Ranked<T>[] {
  const ranked: Ranked<T>[] = [];
  for (const item of items) {
    const match = matchTitle(item.title, query);
    if (match) ranked.push({ item, ...match });
  }
  if (query.trim()) {
    ranked.sort(
      (a, b) => b.score - a.score || a.item.title.length - b.item.title.length || a.item.title.localeCompare(b.item.title),
    );
  }
  return ranked.slice(0, limit);
}

/** A title cut into runs at its matched letters, for a list to mark. */
export function titleRuns(title: string, hits: readonly number[]): Run[] {
  const marked = new Set(hits);
  const runs: Run[] = [];
  Array.from(title).forEach((char, i) => {
    const hit = marked.has(i);
    const last = runs[runs.length - 1];
    if (last && last.hit === hit) last.text += char;
    else runs.push({ text: char, hit });
  });
  return runs;
}
