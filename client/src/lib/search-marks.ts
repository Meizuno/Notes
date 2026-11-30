/** A run of text, and whether it is one of the searched words. */
export interface MarkedRun {
  text: string;
  hit: boolean;
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The query's terms as the server reads them (vault/models.py parse_search):
 * a "quoted phrase" is one term, and the punctuation a sentence leaves on a
 * word's ends ("postgres," "(index)") is not part of it.
 */
function termsOf(query: string): string[] {
  const terms: string[] = [];
  for (const [, phrase, word] of query.toLowerCase().matchAll(/"([^"]*)"|(\S+)/g)) {
    const term =
      phrase !== undefined
        ? phrase.split(/\s+/).filter(Boolean).join(" ")
        : (word ?? "").replace(/^["'«»“”,;:!?()[\]{}<>]+|["'«»“”,;:!?()[\]{}<>.]+$/g, "");
    if (term) terms.push(term);
  }
  return terms;
}

/**
 * `text` cut into runs, the case-insensitive matches of the query's words
 * marked — for showing why a search result matched, as text (never HTML).
 * Words of one letter are left out unless the query is nothing else, or a
 * search for "a b" would mark every a in the snippet.
 */
export function markMatches(text: string, query: string): MarkedRun[] {
  const all = termsOf(query);
  const long = all.filter((w) => w.length > 1);
  const words = [...new Set(long.length ? long : all)];
  if (!text || !words.length) return text ? [{ text, hit: false }] : [];
  const pattern = new RegExp(`(${words.map(escape).join("|")})`, "gi");
  return text
    .split(pattern)
    .filter(Boolean)
    .map((part) => ({ text: part, hit: words.includes(part.toLowerCase()) }));
}

/**
 * `text` cut into runs with the one between `start` and `end` marked — a
 * backlink's context, its link's own words marked. A range outside the text
 * is clamped to it; an empty one marks nothing.
 */
export function markRange(text: string, start: number, end: number): MarkedRun[] {
  const from = Math.min(Math.max(start, 0), text.length);
  const to = Math.min(Math.max(end, from), text.length);
  if (from === to) return text ? [{ text, hit: false }] : [];
  return [
    { text: text.slice(0, from), hit: false },
    { text: text.slice(from, to), hit: true },
    { text: text.slice(to), hit: false },
  ].filter((run) => run.text);
}

/**
 * A search snippet as prose: the server cuts it from the note's markdown, so
 * it can carry `#`, backticks, list markers, link syntax and fold markers.
 * Underscores stay — they are as often part of a word as emphasis.
 */
export function plainSnippet(snippet: string): string {
  return snippet
    .split("\n")
    .map((line) => line.replace(/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, ""))
    .join(" ")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/[*`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
