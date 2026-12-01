// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { Token } from "marked";

import { definitionLength, footnoteId, footnoteRefId, newFootnoteScope } from "../footnotes";
import {
  lexMarkdown,
  lexMarkdownLines,
  renderBlocks,
  renderFootnotes,
  renderMarkdown,
  renderTokens,
  setTaskChecked,
} from "../markdown";
import { buildSectionTree } from "../markdown-sections";
import { toggleNthTask } from "../markdown-source";
import { footnoteFocus, footnoteTarget } from "../prose";
import { FOOTNOTE_ATTR, FOOTNOTE_ID, sanitize } from "../sanitize";
import { noteOutline } from "../toc";

// A way back from the list: an arrow, kept from turning into an emoji.
const BACK = "\u21a9\ufe0e";

/** HTML parsed back into a DOM to ask questions of it. */
function dom(html: string): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

/** Each reference's number, and where its link goes. */
const refs = (host: Element) =>
  Array.from(host.querySelectorAll("sup > a[href^='#fn-']"), (a) => [a.textContent, a.getAttribute("href"), a.id]);

/** The list's entries: each one's id, its words (the ways back aside), and where its ways back go. */
const entries = (host: Element) =>
  Array.from(host.querySelectorAll("section ol > li"), (li) => {
    const back = Array.from(li.querySelectorAll("a[href^='#fnref']"));
    const words = (li.textContent ?? "").replaceAll(BACK, "").replace(/\d+$/, "").trim();
    return [li.id, words, back.map((a) => a.getAttribute("href"))];
  });

const NOTE = [
  "Intro cites one[^b] and another.[^a]",
  "",
  "## First",
  "",
  "Again the first[^b], and one never defined[^x].",
  "",
  "## Second <!-- collapsed -->",
  "",
  "A third, by name[^Note].",
  "",
  "[^a]: Alpha.",
  "[^b]: Beta, with a [link](/other-note).",
  "[^note]: Gamma.",
  "[^unused]: Never cited.",
].join("\n");

describe("footnotes", () => {
  it("are numbered across the whole note, in the order they are first referred to", () => {
    const host = dom(renderMarkdown(NOTE, { footnoteScope: "t" }));
    expect(refs(host)).toEqual([
      ["1", "#fn-t-1", "fnref-t-1"],
      ["2", "#fn-t-2", "fnref-t-2"],
      ["1", "#fn-t-1", "fnref-t-1-2"],
      ["3", "#fn-t-3", "fnref-t-3"],
    ]);
    // A label is matched case aside: [^Note] is [^note].
    expect(host.textContent).toContain("by name3");
  });

  it("leave a reference to a footnote never defined as it was written", () => {
    const host = dom(renderMarkdown(NOTE));
    expect(host.textContent).toContain("never defined[^x].");
    expect(host.querySelectorAll("sup > a")).toHaveLength(4);
  });

  it("are listed at the end, each with a way back to every reference, an unused one last", () => {
    const host = dom(renderMarkdown(NOTE, { footnoteScope: "t" }));
    const section = host.querySelector("section")!;
    expect(section).toBe(host.lastElementChild);
    expect(section.querySelector("div")!.textContent).toBe("Footnotes");
    expect(entries(host)).toEqual([
      ["fn-t-1", "Beta, with a link.", ["#fnref-t-1", "#fnref-t-1-2"]],
      ["fn-t-2", "Alpha.", ["#fnref-t-2"]],
      ["fn-t-3", "Gamma.", ["#fnref-t-3"]],
      ["fn-t-4", "Never cited.", []],
    ]);
    // A footnote's link is an ordinary one; the way back ends its paragraph.
    const first = host.querySelector("section li")!;
    expect(first.querySelector<HTMLAnchorElement>('a[href="/other-note"]')?.dataset.kbRoute).toBe("/other-note");
    expect(first.querySelector("p")!.lastElementChild!.getAttribute("href")).toBe("#fnref-t-1-2");
    expect(first.querySelectorAll("p a[href^='#fnref']")[1]!.textContent).toBe(`${BACK}2`);
    expect(first.querySelector("a[href^='#fnref']")!.getAttribute("aria-label")).toBe("Back to reference 1");
    // Where they were written, they draw nothing.
    expect(host.textContent).not.toContain("[^a]:");
  });

  it("number a slice of the note as the whole note does — the view draws each section on its own", () => {
    const blocks = lexMarkdown(NOTE);
    const tree = buildSectionTree<Token>(blocks);
    // The second section alone: its reference is still the note's third.
    const second = dom(renderTokens(tree.sections[1]!.blocks, { footnoteScope: "v" }));
    expect(refs(second)).toEqual([["3", "#fn-v-3", "fnref-v-3"]]);
    // The list is the note's, drawn on its own, after every section.
    const list = dom(renderFootnotes(blocks, { footnoteScope: "v" }));
    expect(entries(list).map(([id]) => id)).toEqual(["fn-v-1", "fn-v-2", "fn-v-3", "fn-v-4"]);
    expect(renderFootnotes(lexMarkdown("No footnotes[^1] here."))).toBe("");
  });

  it("carry a definition on over indented lines, and a lazy line of its paragraph", () => {
    const src = [
      "Text[^1] and more[^2].",
      "",
      "[^1]: First line",
      "goes on lazily.",
      "",
      "    A second paragraph.",
      "",
      "    - a list",
      "    - in it",
      "[^2]: Next.",
      "",
      "After.",
    ].join("\n");
    const host = dom(renderMarkdown(src, { footnoteScope: "t" }));
    const [one, two] = Array.from(host.querySelectorAll("section ol > li"));
    expect(Array.from(one!.querySelectorAll(":scope > p"), (p) => p.textContent?.replace(/\s+/g, " "))).toEqual([
      "First line goes on lazily.",
      "A second paragraph.",
      BACK,
    ]);
    expect(one!.querySelectorAll("ul li")).toHaveLength(2);
    expect(two!.textContent).toContain("Next.");
    // The paragraph after the definitions is the note's, not a footnote's.
    expect(host.querySelector("section")!.textContent).not.toContain("After.");
    expect(host.querySelector(":scope > p:last-of-type")!.textContent).toBe("After.");
    expect(definitionLength(src.split("\n"), 2)).toBe(7);
    expect(definitionLength(src.split("\n"), 0)).toBe(0);
  });

  it("start a definition even under a paragraph's last line", () => {
    const host = dom(renderMarkdown("A claim.[^1]\n[^1]: Its source."));
    expect(host.querySelector("p")!.textContent).toBe("A claim.1");
    expect(host.querySelector("section li")!.textContent).toContain("Its source.");
  });

  it("are not read inside code", () => {
    const host = dom(renderMarkdown("`[^1]` and\n\n```\n[^1]\n```\n\n[^1]: Defined."));
    expect(host.querySelector("sup")).toBeNull();
    expect(host.querySelector("code")!.textContent).toBe("[^1]");
    // Defined and never referred to (code is not a reference): still listed.
    expect(entries(host)).toHaveLength(1);
  });

  it("take ids of their own scope, so that a note and its preview on one page never share one", () => {
    const one = newFootnoteScope();
    const two = newFootnoteScope();
    expect(one).not.toBe(two);
    const page = document.createElement("div");
    page.innerHTML = renderMarkdown(NOTE, { footnoteScope: one }) + renderMarkdown(NOTE, { footnoteScope: two });
    const ids = Array.from(page.querySelectorAll("[id]"), (el) => el.id).filter((id) => id.startsWith("fn"));
    expect(ids.length).toBe(16);
    expect(new Set(ids).size).toBe(ids.length);
    expect(footnoteId(one, 3)).toMatch(FOOTNOTE_ID);
    expect(footnoteRefId(two, 3, 2)).toMatch(FOOTNOTE_ID);
  });

  it("are not a heading, and not in the outline", () => {
    const src = "## A\n\nx[^1]\n\n## B\n\ny\n\n## C\n\nz\n\n[^1]: # Not a section\n\n    ## Nor this";
    const blocks = lexMarkdown(src);
    const outline = noteOutline(buildSectionTree<Token>(blocks));
    expect(outline.map((e) => e.text)).toEqual(["A", "B", "C"]);
    const list = dom(renderFootnotes(blocks));
    expect(list.querySelector("section > :first-child")!.tagName).toBe("DIV");
  });
});

describe("footnote ids and the sanitizer", () => {
  it("keep the renderer's marks only with this render's nonce", () => {
    const host = document.createElement("div");
    host.append(sanitize(`<a href="#fn-x-1" ${FOOTNOTE_ATTR}="n0nce:fnref-x-1">1</a>`, "n0nce"));
    expect(host.querySelector("a")!.getAttribute(FOOTNOTE_ATTR)).toBe("n0nce:fnref-x-1");
    const forged = document.createElement("div");
    forged.append(sanitize(`<a href="#fn-x-1" ${FOOTNOTE_ATTR}="guess:fnref-x-1">1</a>`, "n0nce"));
    expect(forged.querySelector("a")!.hasAttribute(FOOTNOTE_ATTR)).toBe(false);
  });

  it("let no note give an element a footnote's id, and leave every other id as it was", () => {
    const host = dom(
      renderMarkdown(
        [
          '<p id="fn-1-1">a</p><span id="fnref-1-1-2">b</span>',
          `<a href="#x" ${FOOTNOTE_ATTR}="guess:fn-1-1">c</a>`,
          '<p id="my-anchor">d</p><p id="fn-notes">e</p><p id="title">f</p>',
        ].join("\n\n"),
      ),
    );
    expect(Array.from(host.querySelectorAll("[id]"), (el) => el.id)).toEqual(["my-anchor", "fn-notes"]);
    expect(host.querySelector(`[${FOOTNOTE_ATTR}]`)).toBeNull();
  });

  it("are given by decorate() from the marks, which do not stay on the page", () => {
    const host = dom(renderMarkdown("x[^1]\n\n[^1]: y", { footnoteScope: "s" }));
    expect(host.querySelector(`[${FOOTNOTE_ATTR}]`)).toBeNull();
    expect(host.querySelector("#fnref-s-1")!.tagName).toBe("A");
    expect(host.querySelector("#fn-s-1")!.tagName).toBe("LI");
    // A footnote's link is not dressed as a link to read, nor sent to a new tab.
    expect(host.querySelector("#fnref-s-1")!.hasAttribute("target")).toBe(false);
  });
});

describe("following a footnote", () => {
  const click = (el: Element, init: MouseEventInit = {}) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init });
    Object.defineProperty(e, "target", { value: el });
    return e;
  };

  it("goes from a reference to its entry, and back to the reference", () => {
    const host = dom(renderMarkdown("x[^1]\n\n[^1]: y", { footnoteScope: "f" }));
    document.body.append(host);
    const ref = host.querySelector<HTMLAnchorElement>("#fnref-f-1")!;
    const entry = footnoteTarget(click(ref), host)!;
    expect(entry.id).toBe("fn-f-1");
    expect(footnoteFocus(entry)!.getAttribute("href")).toBe("#fnref-f-1");
    const back = entry.querySelector("a")!;
    expect(footnoteTarget(click(back), host)).toBe(ref);
    expect(footnoteFocus(ref)).toBe(ref);
    // A modifier opens it as the browser would; any other link is not one.
    expect(footnoteTarget(click(ref, { ctrlKey: true }), host)).toBeNull();
    expect(footnoteTarget(click(host.querySelector("p")!), host)).toBeNull();
    host.remove();
  });
});

describe("the preview's block cache and footnotes", () => {
  it("draws a block again when an edit elsewhere renumbers its reference, and the list with it", () => {
    const cache = new Map<string, string>();
    const before = "First[^a].\n\nSecond[^b].\n\n[^a]: A.\n[^b]: B.";
    const one = lexMarkdownLines(before);
    const drawn = renderBlocks(one.tokens, one.lines, { footnoteScope: "p" }, cache);
    expect(drawn.map((b) => dom(b.html).textContent?.trim())).toEqual(["First1.", "Second2.", expect.stringContaining("A.")]);
    // The list is the last block, at the line its first definition is on.
    expect(drawn[2]!.line).toBe(4);

    // A reference to b is added above both: the second paragraph's own source
    // has not changed, but its number has.
    const after = "Now[^b] first[^a].\n\nSecond[^b].\n\n[^a]: A.\n[^b]: B.";
    const two = lexMarkdownLines(after);
    const redrawn = renderBlocks(two.tokens, two.lines, { footnoteScope: "p" }, cache);
    expect(redrawn.map((b) => dom(b.html).textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Now1 first2.",
      "Second1.",
      `Footnotes B. ${BACK} ${BACK}2 A. ${BACK}`,
    ]);
    expect(redrawn.map((b) => b.html)).toEqual(
      renderBlocks(two.tokens, two.lines, { footnoteScope: "p" }).map((b) => b.html),
    );
  });
});

describe("tasks in a footnote", () => {
  it("are drawn in the list, disabled, and not counted with the note's own", () => {
    const src = "[^1]: - [ ] in a footnote\n\n- [ ] the note's own[^1]";
    const blocks = lexMarkdown(src);
    const host = dom(renderTokens(blocks, { interactiveTasks: true }) + renderFootnotes(blocks));
    const boxes = Array.from(host.querySelectorAll<HTMLInputElement>("input[type=checkbox]"));
    expect(boxes.map((b) => b.disabled)).toEqual([false, true]);
    // The note's first task, by the view's count and by the source's.
    expect(setTaskChecked(blocks, 0, true)).toBe(true);
    expect(setTaskChecked(blocks, 1, true)).toBe(false);
    expect(toggleNthTask(src, 0, true)).toBe("[^1]: - [ ] in a footnote\n\n- [x] the note's own[^1]");
    expect(toggleNthTask("[^1]: x\n    - [ ] indented in it\n- [ ] own", 0, true)).toBe(
      "[^1]: x\n    - [ ] indented in it\n- [x] own",
    );
  });
});
