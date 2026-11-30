import { describe, expect, it } from "vitest";

import { markMatches, markRange, plainSnippet } from "../search-marks";

describe("search result marks", () => {
  it("marks every matched word, whatever its case, as text", () => {
    expect(markMatches("TypeScript is typed", "type")).toEqual([
      { text: "Type", hit: true },
      { text: "Script is ", hit: false },
      { text: "type", hit: true },
      { text: "d", hit: false },
    ]);
  });

  it("marks several words, and treats regex characters as letters", () => {
    expect(markMatches("a.b c+d", "a.b c+d").filter((r) => r.hit).map((r) => r.text)).toEqual(["a.b", "c+d"]);
  });

  it("leaves out one-letter words unless the query is nothing else", () => {
    expect(markMatches("a vue app", "a vue").filter((r) => r.hit).map((r) => r.text)).toEqual(["vue"]);
    expect(markMatches("x and y", "x").filter((r) => r.hit).map((r) => r.text)).toEqual(["x"]);
  });

  it("marks a quoted phrase whole, and leaves a sentence's punctuation out", () => {
    const hits = (text: string, query: string) =>
      markMatches(text, query).filter((r) => r.hit).map((r) => r.text);
    expect(hits("the first water came first", '"first water"')).toEqual(["first water"]);
    expect(hits("postgres index", "postgres, (index)")).toEqual(["postgres", "index"]);
  });

  it("returns the text unmarked for an empty query, and nothing for no text", () => {
    expect(markMatches("abc", "  ")).toEqual([{ text: "abc", hit: false }]);
    expect(markMatches("", "abc")).toEqual([]);
  });
});

describe("a backlink's context, its link marked", () => {
  it("marks the range and leaves the rest as text", () => {
    expect(markRange("Read the blue book first.", 5, 18)).toEqual([
      { text: "Read ", hit: false },
      { text: "the blue book", hit: true },
      { text: " first.", hit: false },
    ]);
  });

  it("indexes as the server counted, a unicorn being two", () => {
    const runs = markRange("🦄 DDD here", 3, 6);
    expect(runs.find((r) => r.hit)?.text).toBe("DDD");
  });

  it("keeps an edge or an empty range from making empty runs", () => {
    expect(markRange("DDD", 0, 3)).toEqual([{ text: "DDD", hit: true }]);
    expect(markRange("a b", 2, 2)).toEqual([{ text: "a b", hit: false }]);
    expect(markRange("abc", -4, 99)).toEqual([{ text: "abc", hit: true }]);
  });
});

describe("search snippets as prose", () => {
  it("drops markdown syntax, keeping the words", () => {
    expect(plainSnippet("# Prisma\nTypeScript-first **ORM** for `PostgreSQL`")).toBe(
      "Prisma TypeScript-first ORM for PostgreSQL",
    );
    expect(plainSnippet("- [ ] task one\n- item\n1. first\n> quoted")).toBe("task one item first quoted");
    expect(plainSnippet("see [the docs](https://x.y) ![img](data:z)")).toBe("see the docs");
    expect(plainSnippet("…notes. ## Languages <!-- collapsed --> more")).toBe("…notes. Languages more");
  });

  it("keeps underscores, which are as often part of a word", () => {
    expect(plainSnippet("call __init__ and snake_case")).toBe("call __init__ and snake_case");
  });
});
