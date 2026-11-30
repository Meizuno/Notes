// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Token } from "marked";

import { lexMarkdown, renderTokens } from "../markdown";
import { buildSectionTree } from "../markdown-sections";
import { getCollapsedIndices } from "../markdown-source";
import { currentEntry, nestOutline, noteOutline, type TocEntry } from "../toc";

const outline = (src: string, title?: string) => noteOutline(buildSectionTree<Token>(lexMarkdown(src)), title);
const brief = (entries: TocEntry[]) => entries.map((e) => [e.depth, e.text]);

describe("a note's outline", () => {
  it("lists the sections and the ones under them, not the title the page already shows", () => {
    const src = [
      "# Vue",
      "",
      "Intro.",
      "",
      "## Setup",
      "### Install",
      "#### A detail",
      "### Configure",
      "## Usage",
    ].join("\n");
    expect(brief(outline(src, "Vue"))).toEqual([
      [0, "Setup"],
      [1, "Install"],
      [1, "Configure"],
      [0, "Usage"],
    ]);
  });

  it("counts an h1 that is not the title as a section, a tier above the h2s", () => {
    const src = ["# Notes", "", "# Part one", "## Background", "### Too deep", "# Part two", "## Results"].join("\n");
    expect(brief(outline(src, "Notes"))).toEqual([
      [0, "Part one"],
      [1, "Background"],
      [0, "Part two"],
      [1, "Results"],
    ]);
  });

  it("leaves out a single heading that holds all the others, the title in all but name", () => {
    // A Ukrainian version whose `#` line kept the original's words.
    const src = ["# Running Postgres", "", "## Setup", "### Install", "## Usage"].join("\n");
    expect(brief(outline(src, "Postgres у продакшені"))).toEqual([
      [0, "Setup"],
      [1, "Install"],
      [0, "Usage"],
    ]);
    // A lone h2 around h3s is no different.
    expect(brief(outline("## Overview\n### One\n### Two\n### Three"))).toEqual([
      [0, "One"],
      [0, "Two"],
      [0, "Three"],
    ]);
    // Two of them, or content before the first, and it is a section like any other.
    expect(outline("# A\n## A.1\n# B").map((e) => e.text)).toEqual(["A", "A.1", "B"]);
    expect(outline("### Before\n# Around\n## Inside").map((e) => e.text)).toEqual(["Around", "Inside"]);
  });

  it("takes nothing from a chart, a diagram, a code block, a quote or a list", () => {
    const src = [
      "## Real",
      "",
      "```chart",
      "type: bar",
      "## Month, Sales",
      "Jan, 3",
      "```",
      "",
      "```mermaid",
      "flowchart TD",
      "## A --> B",
      "```",
      "",
      "```md",
      "# Not a heading",
      "## Nor this",
      "```",
      "",
      "> ## Quoted",
      "",
      "- ## In a list",
      "",
      "## Also real",
    ].join("\n");
    expect(outline(src).map((e) => e.text)).toEqual(["Real", "Also real"]);
  });

  it("reads a heading as it is shown, with the anchor it is rendered with", () => {
    const src = ["## Use `ref()` **well** <!-- collapsed -->", "## Notes", "## Notes"].join("\n");
    const blocks = lexMarkdown(src);
    const entries = noteOutline(buildSectionTree<Token>(blocks));
    expect(entries.map((e) => [e.id, e.text])).toEqual([
      ["use-ref-well", "Use ref() well"],
      ["notes", "Notes"],
      ["notes-1", "Notes"],
    ]);
    const host = document.createElement("div");
    host.innerHTML = renderTokens(blocks);
    expect(Array.from(host.querySelectorAll("h2"), (h) => h.id)).toEqual(entries.map((e) => e.id));
  });

  it("gives a heading named like a property of document its anchor", () => {
    // DOMPurify drops an id that would shadow a property of `document`; a
    // heading's is kept (lib/sanitize.ts), so #links reaches "Links".
    const blocks = lexMarkdown("## Links\n\n## Images\n\n## Setup");
    expect(noteOutline(buildSectionTree<Token>(blocks)).map((e) => e.id)).toEqual(["links", "images", "setup"]);
    const host = document.createElement("div");
    host.innerHTML = renderTokens(blocks);
    expect(Array.from(host.querySelectorAll("h2"), (h) => h.id)).toEqual(["links", "images", "setup"]);
  });

  it("knows which sections enclose each heading, numbered as the fold markers are", () => {
    const src = [
      "# Guide <!-- collapsed -->",
      "## Setup <!-- collapsed -->",
      "### Install",
      "```sh",
      "# a comment, not a heading",
      "```",
      "### Configure",
      "## Usage",
    ].join("\n");
    const entries = outline(src, "Guide");
    expect(entries.map((e) => [e.text, e.index, e.within])).toEqual([
      ["Setup", 1, [0]],
      ["Install", 2, [0, 1]],
      ["Configure", 3, [0, 1]],
      ["Usage", 4, [0]],
    ]);
    // The sections a jump has to open are the folded ones among them.
    expect(getCollapsedIndices(src)).toEqual(new Set([0, 1]));
  });

  it("leaves out a heading with nothing to show or link", () => {
    expect(outline("## \n\n## !!!\n\n## Kept").map((e) => e.text)).toEqual(["Kept"]);
  });

  it("is empty for a note without sections", () => {
    expect(outline("Just a paragraph.")).toEqual([]);
    expect(outline("# Title\n\nBody.", "Title")).toEqual([]);
  });
});

describe("the outline as nested lists", () => {
  const entry = (index: number, depth: number): TocEntry => ({ id: `h${index}`, text: `H${index}`, depth, index, within: [] });

  it("puts each inner entry under the outer one before it", () => {
    const groups = nestOutline([entry(0, 0), entry(1, 1), entry(2, 1), entry(3, 0)]);
    expect(groups.map((g) => [g.entry?.index ?? null, g.children.map((c) => c.index)])).toEqual([
      [0, [1, 2]],
      [3, []],
    ]);
  });

  it("keeps inner entries that come before any outer one", () => {
    const groups = nestOutline([entry(0, 1), entry(1, 0)]);
    expect(groups.map((g) => [g.entry?.index ?? null, g.children.map((c) => c.index)])).toEqual([
      [null, [0]],
      [1, []],
    ]);
  });
});

describe("the entry being read", () => {
  const at = (line: number, end: number | null = null) => ({ line, end });

  it("is none while the reader is above the first heading", () => {
    expect(currentEntry([300, 900, 1500], at(200))).toBe(-1);
    expect(currentEntry([], at(200))).toBe(-1);
  });

  it("is the last heading that has come up to the reading line", () => {
    expect(currentEntry([-500, 150, 700], at(200))).toBe(1);
    expect(currentEntry([-500, 200, 700], at(200))).toBe(1);
    expect(currentEntry([-900, -400, -100], at(200))).toBe(2);
  });

  it("passes over a heading hidden in a folded section", () => {
    // The folded one is laid out where its section closed, above the line.
    expect(currentEntry([-500, 100, null, 600], at(200))).toBe(1);
    expect(currentEntry([-500, null, null], at(200))).toBe(0);
  });

  it("at the end of the page, is the last heading in view", () => {
    expect(currentEntry([-500, 150, 500, 750], at(200, 800))).toBe(3);
    expect(currentEntry([-500, 150, 500, 850], at(200, 800))).toBe(2);
    expect(currentEntry([-500, 150, 500, null], at(200, 800))).toBe(2);
  });
});
