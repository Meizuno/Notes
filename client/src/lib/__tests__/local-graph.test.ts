// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { linkedKeys, localGraph, noteKeyOf } from "../local-graph";
import type { Backlink, TreeNote } from "../types";

// A note's neighbourhood: the notes its text links to, read as the reader
// sees links, and the notes linking to it, resolved against the vault.

const tree = (id: string, slug: string, folder: string | null = null): TreeNote => ({
  id,
  slug,
  title: slug.toUpperCase(),
  folder,
  created_at: "2026-01-01T00:00:00.000Z",
});
const backlink = (id: string, slug: string): Backlink => ({
  id,
  slug,
  title: slug.toUpperCase(),
  folder: null,
  context: "",
  link: [0, 0],
});

describe("the note a path names", () => {
  it("reads a link as the server's backlinks do", () => {
    expect(noteKeyOf("/ddd")).toBe("ddd");
    expect(noteKeyOf("/ddd#part")).toBe("ddd");
    expect(noteKeyOf("/ddd/?x=1")).toBe("ddd");
    expect(noteKeyOf("/notes/ddd")).toBe("ddd");
    expect(noteKeyOf("/%D0%BD")).toBe("н");
    for (const href of ["/a/b", "//evil.example", "https://x.y/ddd", "#ddd", "ddd"]) {
      expect(noteKeyOf(href), href).toBeNull();
    }
  });
});

describe("the notes a text links to", () => {
  it("are the links a reader sees, inline, by reference or in HTML, each once", () => {
    const text = [
      "See [a](/alpha) and [again](/alpha#x), [ref][r] and <a href=\"/gamma\">g</a>.",
      "",
      "`[code](/nope)`",
      "",
      "```",
      "[block](/nope-either)",
      "```",
      "",
      "[r]: /beta",
    ].join("\n");
    expect(linkedKeys(text)).toEqual(["alpha", "beta", "gamma"]);
  });
});

describe("the small graph", () => {
  const VAULT = [tree("1", "self", "A"), tree("2", "out"), tree("3", "both", "B/C"), tree("4", "in")];

  it("joins the note to each neighbour once, a note linked both ways as one", () => {
    const graph = localGraph(VAULT[0]!, ["out", "both", "self", "gone", "3"], [backlink("3", "both"), backlink("4", "in")], VAULT);
    expect(graph.nodes.map((n) => [n.slug, n.relation])).toEqual([
      ["self", "self"],
      ["out", "out"],
      ["both", "both"],
      ["in", "in"],
    ]);
    expect(graph.edges).toEqual([
      { source: "1", target: "2" },
      { source: "1", target: "3" },
      { source: "4", target: "1" },
    ]);
  });

  it("is the note alone when nothing links either way", () => {
    expect(localGraph(VAULT[0]!, ["self"], [], VAULT).nodes).toHaveLength(1);
  });
});
