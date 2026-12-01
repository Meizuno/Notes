import { describe, expect, it } from "vitest";

import { type DiffLine, diffLines, diffSequences, diffWords, type Edit, foldUnchanged } from "../diff";

/** `b`, rebuilt from `a` by the edits: what any correct diff must give. */
function apply<T>(a: readonly T[], b: readonly T[], edits: Edit[]): T[] {
  const out: T[] = [];
  let i = 0;
  let j = 0;
  for (const edit of edits) {
    if (edit === "=") {
      expect(a[i]).toBe(b[j]);
      out.push(a[i++]!);
      j++;
    } else if (edit === "-") i++;
    else out.push(b[j++]!);
  }
  expect([i, j]).toEqual([a.length, b.length]);
  return out;
}

const changes = (edits: Edit[]) => edits.filter((e) => e !== "=").length;

describe("the shortest way from one sequence to another", () => {
  it("keeps what both have and changes only the rest", () => {
    const a = [..."ABCABBA"];
    const b = [..."CBABAC"];
    const edits = diffSequences(a, b);
    expect(apply(a, b, edits)).toEqual(b);
    // Myers's own example: five changes is the least there is.
    expect(changes(edits)).toBe(5);
  });

  it("handles the empty and the equal", () => {
    expect(diffSequences([], [])).toEqual([]);
    expect(diffSequences([], ["x"])).toEqual(["+"]);
    expect(diffSequences(["x"], [])).toEqual(["-"]);
    expect(diffSequences(["a", "b"], ["a", "b"])).toEqual(["=", "="]);
  });

  it("is right on sequences it has never seen", () => {
    // A fixed pseudo-random walk, so a failure can be replayed.
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 4;
    for (let round = 0; round < 200; round++) {
      const a = Array.from({ length: next() * 3 + next() }, next);
      const b = Array.from({ length: next() * 3 + next() }, next);
      expect(apply(a, b, diffSequences(a, b))).toEqual(b);
    }
  });

  it("past its limit shows the middle replaced whole, still correctly", () => {
    const a = Array.from({ length: 50 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 50 }, (_, i) => `b${i}`);
    const edits = diffSequences(["same", ...a, "end"], ["same", ...b, "end"], 10);
    expect(edits[0]).toBe("=");
    expect(edits.at(-1)).toBe("=");
    expect(edits.filter((e) => e === "-")).toHaveLength(50);
  });
});

describe("two texts, line by line", () => {
  const kinds = (lines: DiffLine[]) => lines.map((l) => `${l.kind[0]}${l.oldNo ?? "_"}/${l.newNo ?? "_"}`);

  it("numbers each line in the text it is in", () => {
    const lines = diffLines("one\ntwo\nthree", "one\n2\nthree\nfour");
    expect(kinds(lines)).toEqual(["s1/1", "d2/_", "a_/2", "s3/3", "a_/4"]);
  });

  it("marks the words that changed inside a changed line", () => {
    const [, removed, added] = diffLines("# T\nEvents are facts.", "# T\nEvents are durable facts!");
    const changed = (line: DiffLine) => line.parts!.filter((p) => p.changed).map((p) => p.text.trim());
    expect(changed(removed!)).toEqual(["."]);
    expect(changed(added!)).toEqual(["durable", "!"]);
    // The pieces are the whole line, in order.
    expect(removed!.parts!.map((p) => p.text).join("")).toBe("Events are facts.");
    expect(added!.parts!.map((p) => p.text).join("")).toBe("Events are durable facts!");
  });

  it("does not mark words in lines that have little in common", () => {
    expect(diffWords("alpha beta gamma", "one two three")).toBeNull();
    const [removed, added] = diffLines("alpha beta gamma", "one two three");
    expect([removed!.parts, added!.parts]).toEqual([undefined, undefined]);
  });

  it("keeps the text as it is: markup is only text", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const lines = diffLines("safe", evil);
    expect(lines.map((l) => l.text)).toEqual(["safe", evil]);
  });
});

describe("unchanged lines folded away", () => {
  const text = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

  it("keeps three lines around a change, the rest in gaps", () => {
    const before = text(20);
    const after = before.replace("line 10", "line ten");
    const rows = foldUnchanged(diffLines(before, after));
    const gaps = rows.filter((r) => r.kind === "gap");
    expect(gaps.map((g) => (g.kind === "gap" ? g.lines.length : 0))).toEqual([6, 7]);
    expect(rows.filter((r) => r.kind === "same")).toHaveLength(6);
    // Nothing is lost: a gap holds what it hides.
    const shown = rows.flatMap((r) => (r.kind === "gap" ? r.lines : [r]));
    expect(shown.filter((l) => l.kind !== "add").map((l) => l.text).join("\n")).toBe(before);
  });

  it("does not fold a run barely longer than its context", () => {
    // Seven unchanged lines between two changes: three, one, three — no gap.
    const rows = foldUnchanged(diffLines("A\nb\nc\nd\ne\nf\ng\nh\nZ", "A2\nb\nc\nd\ne\nf\ng\nh\nZ2"));
    expect(rows.some((r) => r.kind === "gap")).toBe(false);
  });

  it("is nothing when nothing changed", () => {
    expect(foldUnchanged(diffLines("same\ntext", "same\ntext"))).toEqual([]);
  });
});
