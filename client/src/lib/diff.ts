// What changed between two texts, line by line, and word by word inside a
// changed line: the history panel's comparison of a kept state of a note
// with the note as it is now.
//
// Pure, and only text in, text out: the panel builds its DOM from these
// pieces with text interpolation, never as HTML — a note is untrusted, and so
// is every old state of it.
//
// Myers's O((N+M)·D) diff, after the common start and end are taken off, so
// the usual change — a few lines somewhere in a long note — costs a few
// lines' work. Past `limit` differences the rest is shown as replaced
// whole: two texts that far apart read no better line by line.

/** One step from the old text to the new: a token kept, deleted or inserted. */
export type Edit = "=" | "-" | "+";

/** The steps that turn `a` into `b`, shortest first, or null past `limit` differences. */
function myers<T>(a: readonly T[], b: readonly T[], limit: number): Edit[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  // V as each round found it, k from -d-1 to d+1: what the walk back needs.
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    if (d > limit) return null;
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1]! < v[off + k + 1]!) ? v[off + k + 1]! : v[off + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }

  const edits: Edit[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const before = trace[d]!;
    const at = (k: number) => before[k + d + 1]!;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const fromK = down ? k + 1 : k - 1;
    const fromX = at(fromK);
    const fromY = fromX - fromK;
    while (x > fromX + (down ? 0 : 1) && y > fromY + (down ? 1 : 0)) {
      edits.push("=");
      x--;
      y--;
    }
    edits.push(down ? "+" : "-");
    x = fromX;
    y = fromY;
  }
  while (x > 0 && y > 0) {
    edits.push("=");
    x--;
    y--;
  }
  return edits.reverse();
}

/** The steps from `a` to `b`: whatever both start and end with kept, the middle diffed. */
export function diffSequences<T>(a: readonly T[], b: readonly T[], limit = 2000): Edit[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const middleA = a.slice(start, endA);
  const middleB = b.slice(start, endB);
  const middle = myers(middleA, middleB, limit) ?? [
    ...middleA.map((): Edit => "-"),
    ...middleB.map((): Edit => "+"),
  ];
  const same = (count: number) => Array.from({ length: count }, (): Edit => "=");
  return [...same(start), ...middle, ...same(a.length - endA)];
}

/** A piece of a changed line: `changed` when it is not in the line it is paired with. */
export interface Part {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  kind: "same" | "del" | "add";
  text: string;
  /** Its number in the old text (same, del) and in the new one (same, add), from 1. */
  oldNo: number | null;
  newNo: number | null;
  /** A changed line paired with its counterpart: which words differ. */
  parts?: Part[];
}

// Words, runs of white space, and each other character on its own — so a
// changed comma is a changed comma, not a changed word.
const TOKEN = /[\p{L}\p{N}\p{M}_]+|\s+|[^\p{L}\p{N}\p{M}_\s]/gu;

// Paired lines with less than this share of their text in common are shown
// as a line removed and a line added, without a confetti of marked words.
const MIN_SHARED = 0.4;

/** Which words of an old line and its new counterpart are not in the other, or null when the two are too unlike. */
export function diffWords(before: string, after: string): { before: Part[]; after: Part[] } | null {
  const a = before.match(TOKEN) ?? [];
  const b = after.match(TOKEN) ?? [];
  const edits = diffSequences(a, b, 200);
  const old: Part[] = [];
  const now: Part[] = [];
  const push = (parts: Part[], text: string, changed: boolean) => {
    const last = parts[parts.length - 1];
    if (last && last.changed === changed) last.text += text;
    else parts.push({ text, changed });
  };
  let i = 0;
  let j = 0;
  let shared = 0;
  for (const edit of edits) {
    if (edit === "=") {
      // White space in common says nothing about how alike two lines are.
      shared += a[i]!.trim().length;
      push(old, a[i++]!, false);
      push(now, b[j++]!, false);
    } else if (edit === "-") push(old, a[i++]!, true);
    else push(now, b[j++]!, true);
  }
  const visible = (text: string) => text.replace(/\s+/g, "").length;
  const longer = Math.max(visible(before), visible(after));
  if (longer && shared / longer < MIN_SHARED) return null;
  return { before: old, after: now };
}

/** The two texts line by line: removed lines before added ones in each change, changed pairs marked word by word. */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const edits = diffSequences(a, b);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let at = 0;
  while (at < edits.length) {
    if (edits[at] === "=") {
      lines.push({ kind: "same", text: a[i]!, oldNo: i + 1, newNo: j + 1 });
      i++;
      j++;
      at++;
      continue;
    }
    // A change: every removed and added line up to the next kept one.
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (at < edits.length && edits[at] !== "=") {
      if (edits[at] === "-") {
        removed.push({ kind: "del", text: a[i]!, oldNo: i + 1, newNo: null });
        i++;
      } else {
        added.push({ kind: "add", text: b[j]!, oldNo: null, newNo: j + 1 });
        j++;
      }
      at++;
    }
    for (let p = 0; p < Math.min(removed.length, added.length); p++) {
      const words = diffWords(removed[p]!.text, added[p]!.text);
      if (!words) continue;
      removed[p]!.parts = words.before;
      added[p]!.parts = words.after;
    }
    lines.push(...removed, ...added);
  }
  return lines;
}

/** Unchanged lines folded away: `lines` are what the gap hides, to be shown on asking. */
export interface Gap {
  kind: "gap";
  lines: DiffLine[];
}

export type DiffRow = DiffLine | Gap;

/**
 * The comparison as it is shown: every change with `context` unchanged lines
 * around it, and each longer run of unchanged lines folded into a gap. Empty
 * when nothing changed.
 */
export function foldUnchanged(lines: readonly DiffLine[], context = 3): DiffRow[] {
  if (!lines.some((line) => line.kind !== "same")) return [];
  const rows: DiffRow[] = [];
  let at = 0;
  while (at < lines.length) {
    if (lines[at]!.kind !== "same") {
      rows.push(lines[at++]!);
      continue;
    }
    let end = at;
    while (end < lines.length && lines[end]!.kind === "same") end++;
    const run = lines.slice(at, end);
    const keepBefore = at === 0 ? 0 : context;
    const keepAfter = end === lines.length ? 0 : context;
    if (run.length > keepBefore + keepAfter + 1) {
      rows.push(...run.slice(0, keepBefore));
      rows.push({ kind: "gap", lines: run.slice(keepBefore, run.length - keepAfter) });
      rows.push(...run.slice(run.length - keepAfter));
    } else {
      rows.push(...run);
    }
    at = end;
  }
  return rows;
}
