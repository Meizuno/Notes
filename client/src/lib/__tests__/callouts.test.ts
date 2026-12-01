// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { CALLOUT_TYPES } from "../callouts";
import { drawChart } from "../chart";
import { renderMarkdown } from "../markdown";
import { PROSE } from "../prose";

function dom(src: string, opts: Parameters<typeof renderMarkdown>[1] = {}): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(src, opts);
  return host;
}

const callouts = (host: Element) => Array.from(host.querySelectorAll(".kb-callout"));
/** A callout's title, as read. */
const title = (box: Element) => box.firstElementChild!.textContent?.trim();
/** Which type's look a callout has: the theme colour its title is in. */
const look = (box: Element) =>
  CALLOUT_TYPES.find((type) => box.firstElementChild!.classList.contains(PROSE.calloutLook[type].title));

describe("callouts", () => {
  it("are drawn for each of GitHub's five types, in its colour, with its icon and its name", () => {
    const src = CALLOUT_TYPES.map((type) => `> [!${type.toUpperCase()}]\n> Body of ${type}.`).join("\n\n");
    const host = dom(src);
    const boxes = callouts(host);
    expect(boxes.map(title)).toEqual(["Note", "Tip", "Important", "Warning", "Caution"]);
    expect(boxes.map(look)).toEqual([...CALLOUT_TYPES]);
    for (const [i, box] of boxes.entries()) {
      expect(box.tagName).toBe("DIV");
      expect(box.className).toContain(PROSE.calloutLook[CALLOUT_TYPES[i]!].box);
      expect(box.querySelector("svg[aria-hidden=true]")).not.toBeNull();
      expect(box.querySelector("p")!.textContent).toBe(`Body of ${CALLOUT_TYPES[i]}.`);
    }
    expect(host.querySelector("blockquote")).toBeNull();
    // The marker is syntax, never words.
    expect(host.textContent).not.toContain("[!");
  });

  it("read the marker in any case, and the words after it as the title, markup and all", () => {
    const host = dom("> [!tip] Use **this** one\n> Then the body.\n\n>[!Warning]\n> Careful.");
    const [tip, warning] = callouts(host);
    expect(title(tip!)).toBe("Use this one");
    expect(tip!.firstElementChild!.querySelector("strong")!.textContent).toBe("this");
    expect(look(tip!)).toBe("tip");
    expect(title(warning!)).toBe("Warning");
  });

  it("fold with - and +, as a <details> closed or open", () => {
    const host = dom("> [!note]- Folded\n> Hidden at first.\n\n> [!caution]+\n> Open, but foldable.");
    const [folded, open] = callouts(host) as HTMLDetailsElement[];
    expect(folded!.tagName).toBe("DETAILS");
    expect(folded!.open).toBe(false);
    expect(folded!.querySelector("summary")!.textContent?.trim()).toBe("Folded");
    expect(folded!.textContent).toContain("Hidden at first.");
    expect(open!.tagName).toBe("DETAILS");
    expect(open!.open).toBe(true);
    expect(title(open!)).toBe("Caution");
    // The disclosure is the summary's, turned by CSS while open.
    expect(open!.querySelector("summary > svg.kb-callout-chevron")).not.toBeNull();
  });

  it("draw a type they do not know as a NOTE, under its own name", () => {
    const host = dom("> [!question]\n> Why?\n\n> [!to-do] Later\n> Some day.");
    const [question, todo] = callouts(host);
    expect(look(question!)).toBe("note");
    expect(title(question!)).toBe("Question");
    expect(look(todo!)).toBe("note");
    expect(title(todo!)).toBe("Later");
    expect(title(dom("> [!to-do]\n> x").querySelector(".kb-callout")!)).toBe("To do");
  });

  it("hold any markdown: lists, code, a chart, another callout", () => {
    const src = [
      "> [!important] Steps",
      "> 1. one",
      "> 2. two",
      ">",
      "> ```ts",
      "> const x = 1;",
      "> ```",
      ">",
      "> ```chart",
      "> type: bar",
      "> X, Y",
      "> a, 1",
      "> ```",
      ">",
      "> > [!tip]",
      "> > Nested.",
    ].join("\n");
    const box = callouts(dom(src, { chart: drawChart }))[0]!;
    expect(box.querySelectorAll("ol > li")).toHaveLength(2);
    expect(box.querySelector("pre code")!.textContent).toBe("const x = 1;");
    expect(box.querySelector("[data-kb-copy]")).not.toBeNull();
    expect(box.querySelector("figure svg")).not.toBeNull();
    expect(title(box.querySelector(".kb-callout")!)).toBe("Tip");
  });

  it("sit in a list item and in a quote, and are not in the quote's italics — nor is a chart in one", () => {
    const host = dom("- item\n\n  > [!note]\n  > In a list.\n\n> Quoted:\n>\n> > [!warning]\n> > ```chart\n> > type: bar\n> > X, Y\n> > a, 1\n> > ```", {
      chart: drawChart,
    });
    expect(host.querySelector("li .kb-callout")!.textContent).toContain("In a list.");
    const quoted = host.querySelector("blockquote .kb-callout")!;
    expect(quoted.className).toContain("not-italic");
    expect(quoted.querySelector("figure")!.className).toContain("not-italic");
  });

  it("take in a quote's lazy lines, as a quote does, and stop at a blank line", () => {
    const host = dom("> [!note]\n> First line\nlazy line\n\nAfter.");
    expect(callouts(host)[0]!.querySelector("p")!.textContent).toBe("First line\nlazy line");
    expect(host.lastElementChild!.textContent).toBe("After.");
  });

  it("leave any other quote a quote", () => {
    const host = dom("> Just a quote.\n\n> Not [!NOTE] at the start.\n\n> [!NOTE]: not a marker either");
    expect(callouts(host)).toHaveLength(0);
    expect(host.querySelectorAll("blockquote")).toHaveLength(3);
  });

  it("keep their markup through the sanitizer, and the note's words are text", () => {
    const host = dom('> [!note] <img src=x onerror="alert(1)"> **title**\n> <script>alert(2)</script>body');
    const box = callouts(host)[0]!;
    expect(box.querySelector("[onerror]")).toBeNull();
    expect(box.querySelector("script")).toBeNull();
    expect(box.querySelector("svg path")).not.toBeNull();
    expect(box.textContent).toContain("title");
  });
});
