// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { codeInfos, hasMath, lexMarkdown, lexMarkdownLines, renderBlocks, renderMarkdown } from "../markdown";
import { drawMath } from "../math";
import { maskInlineMath, readInlineMath } from "../math-spec";
import { PROSE } from "../prose";

function dom(src: string, opts: Parameters<typeof renderMarkdown>[1] = { math: drawMath }): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(src, opts);
  return host;
}

/** The TeX each formula was drawn from — what KaTeX's MathML reads back as — and whether it is display. */
const formulas = (host: Element) =>
  Array.from(host.querySelectorAll("math"), (m) => [m.textContent, m.getAttribute("display") === "block"]);

describe("reading math by pandoc's rules", () => {
  it.each([
    ["$x$", "x"],
    ["$x^2 + y$ rest", "x^2 + y"],
    ["$2x$", "2x"],
    ["$a \\$ b$", "a \\$ b"],
    ["$x$, then", "x"],
    ["$$\\sum_i i$$", "\\sum_i i"],
    ["$$ x $$", " x "],
  ])("reads %s as math", (src, tex) => {
    expect(readInlineMath(src)?.tex).toBe(tex);
  });

  it.each([
    ["$5 and $10", "the closing $ follows a space"],
    ["$5-$10", "the closing $ is followed by a digit"],
    ["$ x$", "the opening $ is followed by a space"],
    ["$x $", "the closing $ follows a space"],
    ["$5", "nothing closes it"],
    ["$", "a dollar alone"],
    ["$$", "two, with nothing between"],
    ["$$x$", "a display formula never closed"],
    ["$HOME and $PATH", "the next dollar follows a space"],
  ])("leaves %s as text: %s", (src) => {
    expect(readInlineMath(src)).toBeNull();
  });
});

describe("math in a note", () => {
  it("is drawn as MathML: inline, on lines of its own, and in a math fence", () => {
    const src = [
      "Inline $E = mc^2$ here.",
      "",
      "$$",
      "\\frac{a}{b}",
      "$$",
      "",
      "$$ x + 1 $$",
      "",
      "```math",
      "\\sqrt{2}",
      "```",
      "",
      "In a paragraph, $$y$$ breaks the line.",
    ].join("\n");
    const host = dom(src);
    expect(formulas(host)).toEqual([
      ["E=mc2", false],
      ["ab", true],
      ["x+1", true],
      ["2", true],
      ["y", true],
    ]);
    // On lines of its own, a formula has a box that scrolls sideways.
    const blocks = Array.from(host.querySelectorAll(":scope > div"));
    expect(blocks).toHaveLength(3);
    for (const block of blocks) expect(block.className).toBe(PROSE.math);
    expect(host.querySelector("p math")).not.toBeNull();
    // Nothing of the source is left over: no dollars, no fence.
    expect(host.textContent).not.toContain("$");
    expect(host.querySelector("pre")).toBeNull();
  });

  it("passes the sanitizer whole, with no styles, and none of KaTeX's own wrappers", () => {
    const tex = "\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}\\mathbb{R}\\color{red}{x}\\left(\\frac12\\right)";
    const drawn = drawMath(tex, true);
    expect("html" in drawn).toBe(true);
    const html = (drawn as { html: string }).html;
    const host = dom(`$$${tex}$$`);
    expect(host.querySelector("math")!.outerHTML).toBe(html);
    expect(html).not.toMatch(/semantics|annotation| style=| class=|katex/);
    expect(html).toContain('mathvariant="double-struck"');
  });

  it("never turns money into math, in a paragraph, a list or a table", () => {
    const src = [
      "It costs $5 and $10, or $5-$10, about $20,000 a year.",
      "",
      "- Coffee: $3",
      "- Tea: $2.50 to $4",
      "",
      "| Item | Price |",
      "|------|-------|",
      "| Book | $12 |",
      "| Pen  | $1.50 |",
    ].join("\n");
    const host = dom(src);
    expect(host.querySelector("math")).toBeNull();
    expect(host.textContent).toContain("It costs $5 and $10, or $5-$10, about $20,000 a year.");
    expect(Array.from(host.querySelectorAll("li"), (li) => li.textContent)).toEqual(["Coffee: $3", "Tea: $2.50 to $4"]);
    expect(Array.from(host.querySelectorAll("td"), (td) => td.textContent)).toEqual(["Book", "$12", "Pen", "$1.50"]);
  });

  it("is not a dollar escaped with a backslash", () => {
    const host = dom("Not math: \\$x\\$, and \\$5 is five dollars.");
    expect(host.querySelector("math")).toBeNull();
    expect(host.textContent?.trim()).toBe("Not math: $x$, and $5 is five dollars.");
  });

  it("is never read inside code", () => {
    const host = dom("`$x$` and\n\n```\n$$y$$ and $z$\n```\n\n    $indented$");
    expect(host.querySelector("math")).toBeNull();
    expect(Array.from(host.querySelectorAll("code"), (c) => c.textContent)).toEqual([
      "$x$",
      "$$y$$ and $z$",
      "$indented$",
    ]);
  });

  it("keeps its underscores and asterisks from emphasis around it", () => {
    const host = dom("_where $a_1$ and $b_2$ meet_ and *$x*y$ too*");
    expect(host.querySelector("em")!.querySelectorAll("math")).toHaveLength(2);
    expect(formulas(host).map(([tex]) => tex)).toEqual(["a1", "b2", "x∗y"]);
    expect(maskInlineMath("a $x_1$ b \\$ $5")).toBe("a $aaa$ b \\$ $5");
  });

  it("shows its source until KaTeX is there: as written in a line, as code on lines of its own", () => {
    const host = dom("Inline $x^2$.\n\n$$\ny^2\n$$\n\n```math\nz\n```", {});
    expect(host.querySelector("math")).toBeNull();
    expect(host.querySelector("p")!.textContent).toBe("Inline $x^2$.");
    expect(Array.from(host.querySelectorAll("pre"), (p) => p.textContent)).toEqual(["y^2", "z"]);
  });

  it("that cannot be read shows its source in the error colour, and the note goes on", () => {
    const host = dom("Bad $\\frac{1}{$ inline.\n\n$$\n\\begin{x}\n$$\n\nAfter.");
    const inline = host.querySelector(`p span.${PROSE.mathError.split(" ")[0]}`)!;
    expect(inline.textContent).toBe("$\\frac{1}{$");
    expect(inline.getAttribute("title")).toMatch(/^This formula can't be read: .+/);
    const box = host.querySelector(`.${PROSE.chartError.split(" ")[0]}`)!;
    expect(box.textContent).toContain("This formula can't be read");
    expect(box.querySelector("pre")!.textContent).toBe("\\begin{x}");
    expect(box.querySelector("[data-kb-copy]")).not.toBeNull();
    expect(host.textContent).toContain("After.");
  });

  it("draws \\href and its kind as their source, never as a link", () => {
    const host = dom("$\\href{javascript:alert(1)}{x}$");
    expect(host.querySelector("a, [href]")).toBeNull();
  });

  it("is found anywhere for the renderer to load, and is never code for the highlighter", () => {
    const tokens = lexMarkdown("> [!note]\n> $x$\n\nText[^1]\n\n[^1]: $y$\n\n```math\nz\n```\n\n```ts\nw\n```");
    expect(hasMath(tokens)).toBe(true);
    expect(codeInfos(tokens)).toEqual(["ts"]);
    expect(hasMath(lexMarkdown("[^1]: costs $5"))).toBe(false);
    expect(hasMath(lexMarkdown("- in a list $q$"))).toBe(true);
    expect(hasMath(lexMarkdown("$5 and $10, `$x$`"))).toBe(false);
  });

  it("is drawn again in the preview once KaTeX loads", () => {
    const cache = new Map<string, string>();
    const { tokens, lines } = lexMarkdownLines("# F\n\n$x$");
    const plain = renderBlocks(tokens, lines, {}, cache);
    const drawn = renderBlocks(tokens, lines, { math: drawMath }, cache);
    expect(plain[1]!.html).not.toContain("<math");
    expect(drawn[1]!.html).toContain("<math");
    expect(drawn[1]!.key).not.toBe(plain[1]!.key);
  });
});
