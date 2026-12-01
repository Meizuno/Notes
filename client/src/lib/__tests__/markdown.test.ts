// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Token } from "marked";

import { drawChart } from "../chart";
import { CHART_ERRORS, fillText } from "../chart-spec";
import { loadHighlight, SHIKI_CLASS, type Highlight } from "../highlight";
import {
  codeInfos,
  hasChart,
  hasMermaid,
  isChartInfo,
  isMermaidInfo,
  lexMarkdown,
  renderMarkdown,
  renderTokens,
  setTaskChecked,
  slugify,
} from "../markdown";
import { buildSectionTree } from "../markdown-sections";
import { getCollapsedIndices } from "../markdown-source";
import { createDrawMermaid } from "../mermaid";
import { DIAGRAM_ERRORS, fillText as diagramText } from "../mermaid-spec";
import { handleProseClick, linkKind, PROSE, ROUTE_ATTR } from "../prose";
import { sanitize } from "../sanitize";

/** Render, then parse the result back into a DOM to ask questions of it. */
function dom(src: string, opts: Parameters<typeof renderMarkdown>[1] = {}): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(src, opts);
  return host;
}

describe("sanitizing a note's markdown", () => {
  it("drops script, style and the embedding elements, keeping the text around them", () => {
    const html = renderMarkdown(
      [
        "before",
        "",
        "<script>alert(1)</script>",
        "<style>body{display:none}</style>",
        '<iframe src="https://evil.example"></iframe>',
        '<object data="x.swf"></object><embed src="x.swf">',
        '<base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example">',
        '<link rel="stylesheet" href="https://evil.example/x.css">',
        "",
        "after",
      ].join("\n"),
    );
    for (const tag of ["<script", "<style", "<iframe", "<object", "<embed", "<base", "<meta", "<link"]) {
      expect(html).not.toContain(tag);
    }
    expect(html).not.toContain("alert(1)");
    expect(html).toContain("before");
    expect(html).toContain("after");
  });

  it("drops forms and every form control", () => {
    const host = dom(
      '<form action="https://evil.example"><input name="q"><textarea></textarea><select><option>a</option></select><button>go</button></form>',
    );
    expect(host.querySelector("form, input, textarea, select, option, button")).toBeNull();
  });

  it("drops on* attributes", () => {
    const host = dom('<img src="/x.png" onerror="alert(1)"> <p onclick="alert(2)">hi</p> <a href="/x" onmouseover="alert(3)">x</a>');
    for (const el of Array.from(host.querySelectorAll("*"))) {
      for (const attr of Array.from(el.attributes)) expect(attr.name.startsWith("on")).toBe(false);
    }
  });

  it("keeps only http(s), mailto and relative URLs", () => {
    const host = dom(
      [
        "[js](javascript:alert(1))",
        '<a href="JaVaScRiPt:alert(1)">js2</a>',
        '<a href="data:text/html,hello">data</a>',
        '<a href="vbscript:msgbox">vb</a>',
        '<a href="tel:+420123">tel</a>',
        '<a href="ftp://example.com/f">ftp</a>',
        "[web](https://example.com/a) [plain](http://example.com/b) [mail](mailto:a@example.com)",
        "[rel](/some-note) [frag](#part) [dot](./x) [bare](other/page)",
      ].join("\n\n"),
    );
    const hrefs = Array.from(host.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
      "https://example.com/a",
      "http://example.com/b",
      "mailto:a@example.com",
      "/some-note",
      "#part",
      "./x",
      "other/page",
    ]);
  });

  it("keeps a pasted data:image picture, and no other data: URI", () => {
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const host = dom(`![image](${png})\n\n<img src="data:text/html;base64,PHNjcmlwdD4=">`);
    const srcs = Array.from(host.querySelectorAll("img")).map((i) => i.getAttribute("src"));
    expect(srcs).toEqual([png, null]);
  });

  it("does not let raw HTML forge a task checkbox", () => {
    const host = dom('<span data-kb-task="guess:1"></span> <input type="checkbox" checked>');
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("[data-kb-task]")).toBeNull();
  });

  it("refuses data attributes from raw HTML, so a link cannot claim a route", () => {
    const host = dom('<a href="https://evil.example" data-kb-route="/fine">x</a>');
    const a = host.querySelector("a")!;
    expect(a.hasAttribute(ROUTE_ATTR)).toBe(false);
    expect(a.getAttribute("target")).toBe("_blank");
  });

  it("drops HTML comments, the fold marker among them", () => {
    expect(renderMarkdown("<!-- hidden -->\n\ntext")).not.toContain("hidden");
    const sanitized = sanitize("<p>a<!-- b --></p>");
    expect(sanitized.childNodes[0]!.childNodes).toHaveLength(1);
  });
});

describe("heading anchors", () => {
  it("are kept even when named like a property of document", () => {
    const host = document.createElement("div");
    host.append(sanitize('<h2 id="links">Links</h2><h3 id="title">Title</h3><h4 id="open">Open</h4>'));
    expect(Array.from(host.querySelectorAll("h2, h3, h4"), (h) => h.id)).toEqual(["links", "title", "open"]);
  });

  it("but nothing else is: the clobbering guard holds off headings", () => {
    const host = document.createElement("div");
    host.append(sanitize('<a id="links" href="/x">x</a><img name="cookie" id="images" src="/a.png"><p id="title">p</p>'));
    expect(host.querySelector("a")!.id).toBe("");
    expect(host.querySelector("img")!.getAttribute("name")).toBeNull();
    expect(host.querySelector("img")!.id).toBe("");
    expect(host.querySelector("p")!.id).toBe("");
  });
});

describe("links", () => {
  it("routes an internal link through the app, keeping its href", () => {
    const a = dom("[Other note](/other-note)").querySelector("a")!;
    expect(a.getAttribute("href")).toBe("/other-note");
    expect(a.getAttribute(ROUTE_ATTR)).toBe("/other-note");
    expect(a.hasAttribute("target")).toBe(false);
    expect(a.className).toContain(PROSE.linkInternal);
  });

  it("opens an external link in a new tab WITH its href", () => {
    for (const src of ["[site](https://example.com/page?q=1)", "https://example.com/page?q=1"]) {
      const a = dom(src).querySelector("a")!;
      expect(a.getAttribute("href")).toBe("https://example.com/page?q=1");
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noopener noreferrer");
      expect(a.hasAttribute(ROUTE_ATTR)).toBe(false);
      expect(a.className).toContain(PROSE.linkExternal);
    }
  });

  it("treats a raw-HTML <a> the same way", () => {
    const host = dom('<a href="/inside">in</a> <a href="https://example.com" target="_self">out</a>');
    const [inside, outside] = Array.from(host.querySelectorAll("a"));
    expect(inside!.getAttribute(ROUTE_ATTR)).toBe("/inside");
    expect(outside!.getAttribute("target")).toBe("_blank");
  });

  it("never mistakes another host for an internal path", () => {
    expect(linkKind("/note")).toBe("internal");
    expect(linkKind("/new?title=x")).toBe("internal");
    expect(linkKind("//evil.example/x")).toBe("external");
    expect(linkKind("/\\evil.example")).toBe("external");
    expect(linkKind("#part")).toBe("anchor");
    expect(linkKind("mailto:a@example.com")).toBe("external");
    expect(linkKind(null)).toBe("none");
    const a = dom("[x](//evil.example/x)").querySelector("a")!;
    expect(a.hasAttribute(ROUTE_ATTR)).toBe(false);
    expect(a.getAttribute("target")).toBe("_blank");
  });

  it("leaves an in-page anchor in the page", () => {
    const a = dom("[jump](#part)").querySelector("a")!;
    expect(a.getAttribute("href")).toBe("#part");
    expect(a.hasAttribute("target")).toBe(false);
    expect(a.hasAttribute(ROUTE_ATTR)).toBe(false);
  });

  it("navigates on a plain click of an internal link, and only then", () => {
    const host = dom("[in](/target-note) [out](https://example.com)");
    document.body.append(host);
    const [inside, outside] = Array.from(host.querySelectorAll("a"));
    const navigate = vi.fn();
    host.addEventListener("click", (e) => handleProseClick(e, navigate));
    // What the app left the browser to do, recorded before the test stops the
    // browser doing it (jsdom cannot navigate).
    const leftToBrowser: boolean[] = [];
    const record = (e: Event) => {
      leftToBrowser.push(!e.defaultPrevented);
      e.preventDefault();
    };
    document.addEventListener("click", record);

    inside!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(navigate).toHaveBeenCalledWith("/target-note");

    // A modifier asks for the browser's own behaviour (a new tab).
    inside!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));

    outside!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

    expect(leftToBrowser).toEqual([false, true, true]);
    expect(navigate).toHaveBeenCalledTimes(1);
    document.removeEventListener("click", record);
    host.remove();
  });
});

describe("code blocks", () => {
  let highlight: Highlight;
  beforeAll(async () => {
    highlight = await loadHighlight(["ts", "bash"]);
  });

  it("are wrapped with a copy button, the code escaped, before Shiki has loaded", () => {
    const host = dom("```ts\nconst a = 1 < 2 && '<b>';\n```");
    const wrap = host.querySelector("div")!;
    expect(wrap.className).toContain(PROSE.preWrap);
    const button = wrap.querySelector("button[data-kb-copy]")!;
    expect(button.getAttribute("aria-label")).toBe("Copy code");
    const pre = wrap.querySelector("pre")!;
    expect(pre.className).toBe(PROSE.pre);
    expect(pre.textContent).toBe("const a = 1 < 2 && '<b>';");
    expect(host.querySelector("b")).toBeNull();
  });

  it("are coloured by Shiki with every palette's themes as variables", () => {
    const host = dom("```ts\nconst answer: number = 42;\n```", { highlight });
    const wrap = host.querySelector("div")!;
    // The wrapper says what Shiki would: lib/highlight.ts's themes, all of them.
    expect([...wrap.classList].filter((c) => !PROSE.preWrap.split(" ").includes(c)).join(" ")).toBe(SHIKI_CLASS);
    const spans = Array.from(host.querySelectorAll("code span[style]"));
    expect(spans.length).toBeGreaterThan(1);
    const style = spans[0]!.getAttribute("style") ?? "";
    // One colour per palette and mode, which main.css chooses between.
    for (const key of ["light", "dark", "classic-light", "classic-dark", "quiet-light", "quiet-dark"]) {
      expect(style).toContain(`--shiki-${key}:`);
    }
    expect(host.querySelector("pre")!.textContent).toBe("const answer: number = 42;");
  });

  it("highlight a language by any of its names", () => {
    const host = dom("```bash\necho hi\n```", { highlight });
    expect(host.querySelectorAll("code span[style]").length).toBeGreaterThan(0);
  });

  it("render an unknown language as plain text, losing nothing", () => {
    const code = "x := <weird> & 'stuff'\nline two";
    const host = dom("```klingon\n" + code + "\n```", { highlight });
    expect(host.querySelector("pre")!.textContent).toBe(code);
  });

  it("copy the block's text", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const host = dom("```ts\nconst a = 1;\nconst b = 2;\n```", { highlight });
    document.body.append(host);
    host.addEventListener("click", (e) => handleProseClick(e, () => {}));
    const button = host.querySelector<HTMLButtonElement>("[data-kb-copy]")!;
    button.querySelector("svg")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(button.classList.contains("is-copied")).toBe(true));
    expect(writeText).toHaveBeenCalledWith("const a = 1;\nconst b = 2;");
    expect(button.getAttribute("aria-label")).toBe("Copied");
    host.remove();
  });

  it("are listed for the highlighter by their info strings", () => {
    expect(codeInfos(lexMarkdown("```ts\na\n```\n\n> ```py\n> b\n> ```\n\n```\nc\n```"))).toEqual(["ts", "py", ""]);
  });

  it("keep inline code apart: only code outside a block is a pill", () => {
    const host = dom("Use `npm i` here.\n\n```\nnpm i\n```");
    const [inline, block] = Array.from(host.querySelectorAll("code"));
    expect(inline!.className).toBe(PROSE.code);
    expect(block!.className).toBe("");
  });
});

describe("tables", () => {
  it("are a real table laid out as the prose grid, sized to its columns", () => {
    const host = dom("| a | b | c |\n|---|:-:|--:|\n| 1 | `2` | 3 |\n| 4 | 5 | 6 |");
    const wrap = host.firstElementChild!;
    expect(wrap.className).toBe(PROSE.tableWrap);
    const table = wrap.querySelector("table")!;
    expect(table.className).toBe(PROSE.table);
    expect(table.getAttribute("role")).toBe("table");
    expect(table.style.getPropertyValue("--prose-cols")).toBe("3");
    expect(table.querySelectorAll("th")).toHaveLength(3);
    expect(table.querySelector("th")!.className).toBe(PROSE.th);
    expect(table.querySelector("td")!.className).toBe(PROSE.td);
    expect(table.querySelector("thead")!.className).toBe(PROSE.thead);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(2);
  });
});

describe("task lists", () => {
  const src = "- [ ] one\n- [x] two\n- plain";

  it("carry GFM's classes and a checkbox per task, in order", () => {
    const host = dom(src, { interactiveTasks: true });
    const ul = host.querySelector("ul")!;
    expect(ul.classList.contains("contains-task-list")).toBe(true);
    const items = Array.from(ul.querySelectorAll("li"));
    expect(items.map((li) => li.classList.contains("task-list-item"))).toEqual([true, true, false]);
    const boxes = Array.from(host.querySelectorAll<HTMLInputElement>("input[type=checkbox]"));
    expect(boxes.map((b) => b.checked)).toEqual([false, true]);
    expect(boxes.some((b) => b.disabled)).toBe(false);
  });

  it("are disabled in the preview", () => {
    const boxes = Array.from(dom(src).querySelectorAll<HTMLInputElement>("input[type=checkbox]"));
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => b.disabled)).toBe(true);
  });
});

describe("prose styling", () => {
  it("dresses each element as the Nuxt app's prose components did", () => {
    const host = dom("# One\n\n## Two\n\npara **bold** _em_\n\n> quote\n\n1. a\n\n---\n\n![alt](/pic.png)");
    expect(host.querySelector("h1")!.className).toBe(PROSE.h1);
    expect(host.querySelector("h2")!.className).toBe(PROSE.h2);
    expect(host.querySelector("p")!.className).toBe(PROSE.p);
    expect(host.querySelector("strong")!.className).toBe(PROSE.strong);
    expect(host.querySelector("em")!.className).toBe("");
    expect(host.querySelector("blockquote")!.className).toBe(PROSE.blockquote);
    expect(host.querySelector("ol")!.className).toBe(PROSE.ol);
    expect(host.querySelector("hr")!.className).toBe(PROSE.hr);
    const img = host.querySelector("img")!;
    expect(img.className).toBe(PROSE.img);
    expect(img.getAttribute("src")).toBe("/pic.png");
  });

  it("treats single newlines as spaces, as remark did", () => {
    expect(dom("one\ntwo").querySelector("br")).toBeNull();
  });
});

describe("heading sections", () => {
  const src = [
    "Intro line.",
    "",
    "# Alpha",
    "a text",
    "",
    "## Beta <!-- collapsed -->",
    "b text",
    "",
    "```md",
    "# not a heading",
    "```",
    "",
    "## Gamma",
    "",
    "# Alpha",
  ].join("\n");

  it("nest the lexed blocks under their headings", () => {
    const tree = buildSectionTree<Token>(lexMarkdown(src));
    expect(tree.lead.map((t) => t.type)).toEqual(["paragraph"]);
    expect(tree.sections.map((s) => s.level)).toEqual([1, 1]);
    const alpha = tree.sections[0]!;
    expect(alpha.blocks.map((t) => t.type)).toEqual(["paragraph"]);
    expect(alpha.children.map((s) => s.level)).toEqual([2, 2]);
    expect(alpha.children[0]!.blocks.map((t) => t.type)).toEqual(["paragraph", "code"]);
  });

  it("number headings the way the source markers do", () => {
    const tree = buildSectionTree<Token>(lexMarkdown(src));
    const indices: number[] = [];
    const walk = (list: typeof tree.sections) => {
      for (const s of list) {
        indices.push(s.index);
        walk(s.children);
      }
    };
    walk(tree.sections);
    expect(indices).toEqual([0, 1, 2, 3]);
    // The collapsed marker sits on "Beta" — section 1 in both numberings.
    expect(getCollapsedIndices(src)).toEqual(new Set([1]));
    expect(tree.sections[0]!.children[0]!.index).toBe(1);
  });

  it("render a heading on its own, without the fold marker, with an anchor id", () => {
    const tree = buildSectionTree<Token>(lexMarkdown(src));
    const beta = tree.sections[0]!.children[0]!;
    const html = renderTokens([beta.heading]);
    expect(html).not.toContain("collapsed");
    const host = document.createElement("div");
    host.innerHTML = html;
    const h2 = host.querySelector("h2")!;
    expect(h2.textContent).toBe("Beta");
    expect(h2.id).toBe("beta");
  });

  it("give repeated headings distinct ids across the whole note", () => {
    const tree = buildSectionTree<Token>(lexMarkdown(src));
    const ids = tree.sections.map((s) => {
      const host = document.createElement("div");
      host.innerHTML = renderTokens([s.heading]);
      return host.querySelector("h1")!.id;
    });
    expect(ids).toEqual(["alpha", "alpha-1"]);
  });

  it("render nothing for blank lines between blocks", () => {
    expect(lexMarkdown("a\n\n\n\nb").map((t) => t.type)).toEqual(["paragraph", "paragraph"]);
  });

  it("slug headings as GitHub does", () => {
    expect(slugify("Hello, World! Ünïcode 2")).toBe("hello-world-ünïcode-2");
    expect(slugify("  `code` and  spaces ")).toBe("code-and--spaces");
  });
});

describe("ticking a task", () => {
  it("is remembered by the lexed blocks, so a later render keeps it", () => {
    const blocks = lexMarkdown("- [ ] one\n\n  more\n\n- [x] two\n\n```\n- [ ] not a task\n```\n\n- [ ] three");
    expect(setTaskChecked(blocks, 0, true)).toBe(true);
    expect(setTaskChecked(blocks, 2, true)).toBe(true);
    expect(setTaskChecked(blocks, 1, false)).toBe(true);
    expect(setTaskChecked(blocks, 3, true)).toBe(false);
    const host = document.createElement("div");
    host.innerHTML = renderTokens(blocks, { interactiveTasks: true });
    const boxes = Array.from(host.querySelectorAll<HTMLInputElement>("input[type=checkbox]"));
    expect(boxes.map((b) => b.checked)).toEqual([true, false, true]);
  });
});

describe("lexMarkdownLines", () => {
  it("gives each drawn block the source line it starts on", async () => {
    const { lexMarkdownLines } = await import("../markdown");
    const src = "# Title\n\nFirst paragraph\nstill first.\n\n- a\n- b\n\n```ts\nx\n```\n\n[ref]: https://x.y\n\nLast";
    const { tokens, lines } = lexMarkdownLines(src);
    expect(tokens.map((t) => t.type)).toEqual(["heading", "paragraph", "list", "code", "paragraph"]);
    expect(lines).toEqual([0, 2, 5, 8, 14]);
  });
});

describe("the preview's block cache", () => {
  it("draws what an uncached render draws, and re-renders only the block that changed", async () => {
    const { lexMarkdownLines, renderTokensWithLines } = await import("../markdown");
    const before = "# A\n\nFirst paragraph.\n\n- one\n- two\n\n## A\n\nLast.";
    const after = "# A\n\nFirst paragraph, edited.\n\n- one\n- two\n\n## A\n\nLast.";
    const cache = new Map<string, string>();
    const one = lexMarkdownLines(before);
    expect(renderTokensWithLines(one.tokens, one.lines, {}, cache)).toBe(renderTokensWithLines(one.tokens, one.lines));
    expect(cache.size).toBe(one.tokens.length);

    const two = lexMarkdownLines(after);
    const cached = renderTokensWithLines(two.tokens, two.lines, {}, cache);
    expect(cached).toBe(renderTokensWithLines(two.tokens, two.lines));
    // One new entry: the edited paragraph. The rest came from the cache.
    expect(cache.size).toBe(one.tokens.length + 1);
    // Two headings with the same text keep their own ids (a, a-1).
    expect(cached).toContain('id="a"');
    expect(cached).toContain('id="a-1"');
  });
});

describe("chart blocks", () => {
  const CHART = "```chart\ntype: bar\ntitle: Costs\nMonth, Food, Rent\nJan, 120, 900\nFeb, 90, 900\n```";

  /** Every element and attribute of a fragment, in order — what the sanitizer could have taken away. */
  const shape = (root: Element) =>
    Array.from(root.querySelectorAll("*")).map(
      (el) => `${el.tagName.toLowerCase()}[${Array.from(el.attributes, (a) => `${a.name}=${a.value}`).sort().join(" ")}]`,
    );

  it("are known by the first word of the info string, in any case", () => {
    expect(isChartInfo("chart")).toBe(true);
    expect(isChartInfo(" Chart  title=x")).toBe(true);
    expect(isChartInfo("charts")).toBe(false);
    expect(isChartInfo("")).toBe(false);
    expect(isChartInfo(undefined)).toBe(false);
  });

  it("are found anywhere, and are not code for the highlighter", () => {
    const tokens = lexMarkdown("```ts\na\n```\n\n> ```chart\n> type: bar\n> ```\n\n- ```Chart\n  x\n  ```");
    expect(hasChart(tokens)).toBe(true);
    expect(codeInfos(tokens)).toEqual(["ts"]);
    expect(hasChart(lexMarkdown("```ts\nchart\n```\n\nchart"))).toBe(false);
  });

  it("show their source as plain code until the chart renderer is there — never highlighted", async () => {
    const highlight = await loadHighlight(["yaml"]);
    for (const opts of [{}, { highlight }]) {
      const host = dom(CHART, opts);
      expect(host.querySelector("figure, svg[role=img]")).toBeNull();
      expect(host.querySelector("pre")!.textContent).toBe("type: bar\ntitle: Costs\nMonth, Food, Rent\nJan, 120, 900\nFeb, 90, 900");
      expect(host.querySelector("code span[style]")).toBeNull();
      expect(host.querySelector("div")!.classList.contains("shiki")).toBe(false);
    }
  });

  it("are drawn once it is, passing the sanitizer whole", () => {
    const host = dom(CHART, { chart: drawChart });
    const figure = host.querySelector("figure")!;
    expect(figure.querySelector("svg")!.querySelectorAll("path")).toHaveLength(4);
    // Nothing the chart is made of is a thing the sanitizer removes.
    const drawn = document.createElement("div");
    drawn.innerHTML = drawChart("type: bar\ntitle: Costs\nMonth, Food, Rent\nJan, 120, 900\nFeb, 90, 900");
    const svgShape = (root: Element) => shape(root.querySelector("svg")!);
    expect(svgShape(figure)).toEqual(svgShape(drawn));
    expect(figure.querySelector("svg")!.getAttribute("viewBox")).toBe("0 0 640 320");
    expect(figure.querySelector("svg")!.getAttribute("aria-label")).toContain("Costs");
    // The data table is dressed as any other table, and the chart has no copy button.
    expect(figure.querySelector("table")!.className).toContain(PROSE.table);
    expect(figure.querySelector("[data-kb-copy]")).toBeNull();
  });

  it("are drawn inside a list or a quote too, without breaking the blocks around them", () => {
    const host = dom(`Before.\n\n> ${CHART.split("\n").join("\n> ")}\n\nAfter.`, { chart: drawChart });
    expect(host.querySelector("blockquote figure svg")).not.toBeNull();
    expect(host.textContent).toContain("Before.");
    expect(host.textContent).toContain("After.");
  });

  it("that are wrong say so over their source, with the source's copy button, and the note goes on", () => {
    const host = dom("```chart\ntype: bar\n```\n\nAfter.", { chart: drawChart });
    const box = host.querySelector(`.${PROSE.chartError.split(" ")[0]}`)!;
    expect(box.textContent).toContain(fillText(CHART_ERRORS.noData));
    expect(box.querySelector("pre")!.textContent).toBe("type: bar");
    expect(box.querySelector("[data-kb-copy]")).not.toBeNull();
    expect(host.textContent).toContain("After.");
  });

  it("leave raw SVG in a note to the sanitizer, as before", () => {
    const host = dom('<figure class="my-4"><svg viewBox="0 0 1 1" onload="alert(1)"><script>alert(2)</script></svg></figure>', {
      chart: drawChart,
    });
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("[onload]")).toBeNull();
  });

  it("are drawn again in the preview once the renderer loads, and when their source changes", async () => {
    const { lexMarkdownLines, renderBlocks } = await import("../markdown");
    const cache = new Map<string, string>();
    const src = `# Costs\n\n${CHART}`;
    const one = lexMarkdownLines(src);
    const plain = renderBlocks(one.tokens, one.lines, {}, cache);
    const drawn = renderBlocks(one.tokens, one.lines, { chart: drawChart }, cache);
    expect(plain[1]!.html).not.toContain('role="img"');
    expect(drawn[1]!.html).toContain('role="img"');
    expect(drawn[1]!.key).not.toBe(plain[1]!.key);

    const two = lexMarkdownLines(src.replace("Jan, 120", "Jan, 500"));
    const edited = renderBlocks(two.tokens, two.lines, { chart: drawChart }, cache);
    expect(edited[0]!.key).toBe(drawn[0]!.key);
    expect(edited[1]!.key).not.toBe(drawn[1]!.key);
    expect(edited[1]!.html).toContain("Jan · Food: 500");
  });
});

describe("mermaid blocks", () => {
  const DIAGRAM = "```mermaid\nflowchart LR\n  A[Start] -->|go| B{Done?}\n```";
  // Text measured by its length, so the picture is the same on any machine.
  const drawMermaid = createDrawMermaid({ measure: (text, font) => text.length * font.size * 0.6 });

  /** Every element and attribute of a fragment, in order — what the sanitizer could have taken away. */
  const shape = (root: Element) =>
    Array.from(root.querySelectorAll("*")).map(
      (el) => `${el.tagName.toLowerCase()}[${Array.from(el.attributes, (a) => `${a.name}=${a.value}`).sort().join(" ")}]`,
    );

  it("are known by the first word of the info string, in any case", () => {
    expect(isMermaidInfo("mermaid")).toBe(true);
    expect(isMermaidInfo(" Mermaid  title=x")).toBe(true);
    expect(isMermaidInfo("mermaids")).toBe(false);
    expect(isMermaidInfo("")).toBe(false);
    expect(isMermaidInfo(undefined)).toBe(false);
  });

  it("are found anywhere, and are not code for the highlighter", () => {
    const tokens = lexMarkdown("```ts\na\n```\n\n> ```mermaid\n> graph TD\n> ```\n\n- ```MERMAID\n  x\n  ```");
    expect(hasMermaid(tokens)).toBe(true);
    expect(hasChart(tokens)).toBe(false);
    expect(codeInfos(tokens)).toEqual(["ts"]);
    expect(hasMermaid(lexMarkdown("```ts\nmermaid\n```\n\nmermaid"))).toBe(false);
  });

  it("show their source as plain code until the diagram renderer is there — never highlighted", async () => {
    const highlight = await loadHighlight(["yaml"]);
    for (const opts of [{}, { highlight }, { chart: drawChart }]) {
      const host = dom(DIAGRAM, opts);
      expect(host.querySelector("figure, svg[role=img]")).toBeNull();
      expect(host.querySelector("pre")!.textContent).toBe("flowchart LR\n  A[Start] -->|go| B{Done?}");
      expect(host.querySelector("code span[style]")).toBeNull();
    }
  });

  it("are drawn once it is", () => {
    const host = dom(DIAGRAM, { mermaid: drawMermaid });
    const figure = host.querySelector("figure")!;
    expect(figure.querySelector("svg[role=img]")!.getAttribute("aria-label")).toBe("Flowchart: 2 nodes, 1 link");
    // The text version is dressed as any other list, and the diagram has no copy button.
    expect(figure.querySelector("details ul")!.className).toContain(PROSE.ul);
    expect(figure.querySelector("[data-kb-copy]")).toBeNull();
  });

  it("pass the sanitizer whole: nothing a diagram is made of is a thing it removes", () => {
    const flowchart = [
      "---",
      "title: Everything",
      "---",
      "flowchart LR",
      "  a[rect] --> b(round) --- c([stadium]) -.-> d[[subroutine]] -.- e[(cylinder)]",
      "  e ==> f((circle)) === g(((double))) --o h>odd] --x i{rhombus}",
      "  i <-->|both| j{{hexagon}} o--o k[/lean/] x--x l[\\back\\] -- text --> m[/trap\\] ~~~ n[\\inv/]",
      "  subgraph s [Group]",
      "    subgraph t [Inner]",
      "      n --> n",
      "    end",
      "  end",
      "  a --> s",
      "  classDef warn fill:#fde68a,stroke:#d97706,color:#78350f,stroke-width:2px,stroke-dasharray:4 2",
      "  class a warn",
    ].join("\n");
    const sequence = [
      "sequenceDiagram",
      "  title Everything",
      "  autonumber",
      "  actor U as User",
      "  participant S as Server",
      "  U->>+S: arrow",
      "  S-->>-U: dotted",
      "  U-xS: cross",
      "  U-)S: open",
      "  U<<->>S: both",
      "  S->>S: self",
      "  Note over U,S: note",
      "  loop every minute",
      "    alt yes",
      "      U->S: a",
      "    else no",
      "      U-->S: b",
      "    end",
      "  end",
      "  rect rgba(139, 92, 246, 0.15)",
      "    U->>S: tinted",
      "  end",
    ].join("\n");
    const tags = new Set<string>();
    const attributes = new Set<string>();
    for (const source of [flowchart, sequence]) {
      const host = dom(`\`\`\`mermaid\n${source}\n\`\`\``, { mermaid: drawMermaid });
      const drawn = document.createElement("div");
      drawn.innerHTML = drawMermaid(source);
      // Each picture numbers its markers apart; past that, the two are the same.
      const svgShape = (root: Element) => shape(root.querySelector("svg")!).map((s) => s.replace(/kb-mmd-\d+/g, "kb-mmd-N"));
      expect(svgShape(host)).toEqual(svgShape(drawn));
      for (const el of Array.from(drawn.querySelectorAll("svg, svg *"))) {
        tags.add(el.tagName.toLowerCase());
        for (const a of Array.from(el.attributes)) attributes.add(a.name);
      }
    }
    // What a diagram is made of — so a test fails here, not in a browser,
    // should a later sanitizer rule take any of it away.
    for (const tag of ["svg", "title", "defs", "marker", "g", "path", "polygon", "rect", "circle", "line", "text", "tspan"]) {
      expect(tags, tag).toContain(tag);
    }
    for (const attr of [
      "viewbox",
      "role",
      "aria-label",
      "style",
      "id",
      "markerwidth",
      "markerheight",
      "markerunits",
      "orient",
      "refx",
      "refy",
      "marker-start",
      "marker-end",
      "transform",
      "points",
      "d",
      "rx",
      "fill",
      "stroke",
      "stroke-width",
      "stroke-dasharray",
      "stroke-linecap",
      "stroke-linejoin",
      "text-anchor",
      "font-size",
      "font-weight",
      "dy",
      "class",
    ]) {
      expect([...attributes].map((a) => a.toLowerCase()), attr).toContain(attr);
    }
  });

  it("that are wrong say so over their source, with the source's copy button, and the note goes on", () => {
    const host = dom("```mermaid\nflowchart TD\n  A[oops\n```\n\nAfter.", { mermaid: drawMermaid });
    const box = host.querySelector(`.${PROSE.chartError.split(" ")[0]}`)!;
    expect(box.textContent).toContain(diagramText(DIAGRAM_ERRORS.unclosedText, { line: 2, id: "A", close: "]" }));
    expect(box.querySelector("pre")!.textContent).toBe("flowchart TD\n  A[oops");
    expect(box.querySelector("[data-kb-copy]")).not.toBeNull();
    expect(host.textContent).toContain("After.");
  });

  it("are drawn again in the preview once the renderer loads, and when their source changes", async () => {
    const { lexMarkdownLines, renderBlocks } = await import("../markdown");
    const cache = new Map<string, string>();
    const src = `# Flow\n\n${DIAGRAM}`;
    const one = lexMarkdownLines(src);
    const plain = renderBlocks(one.tokens, one.lines, {}, cache);
    const drawn = renderBlocks(one.tokens, one.lines, { mermaid: drawMermaid }, cache);
    expect(plain[1]!.html).not.toContain('role="img"');
    expect(drawn[1]!.html).toContain('role="img"');
    expect(drawn[1]!.key).not.toBe(plain[1]!.key);
    // Another renderer is another key, though the source is the same.
    const other = renderBlocks(one.tokens, one.lines, { mermaid: createDrawMermaid() }, cache);
    expect(other[1]!.html).toContain('role="img"');
    // Every block is kept once per set of renderers it was drawn with.
    expect(cache.size).toBe(6);

    const two = lexMarkdownLines(src.replace("go", "went"));
    const edited = renderBlocks(two.tokens, two.lines, { mermaid: drawMermaid }, cache);
    expect(edited[0]!.key).toBe(drawn[0]!.key);
    expect(edited[1]!.key).not.toBe(drawn[1]!.key);
    expect(edited[1]!.html).toContain(">went<");
  });
});

describe("an uploaded image", () => {
  const url = "/api/files/0b7f6c1e-1d2a-4b9e-9a51-6c1e2f3a4b5c";

  it("keeps its root-absolute address, written as Markdown or as HTML", () => {
    // Nothing new is let through for it: a relative address always passed.
    const host = dom(`![Shot](${url})\n\n<img src="${url}" alt="raw">`);
    const images = Array.from(host.querySelectorAll("img"));
    expect(images.map((i) => i.getAttribute("src"))).toEqual([url, url]);
    expect(images[0]!.alt).toBe("Shot");
    expect(images[0]!.className).toBe(PROSE.img);
    const sanitized = sanitize(`<img src="${url}">`);
    expect(sanitized.querySelector("img")!.getAttribute("src")).toBe(url);
  });

  it("while it uploads, shows its placeholder's words and fetches nothing", () => {
    const host = dom("![Uploading <b>shot</b>.png…](uploading:k3x9q2-1)");
    expect(host.querySelector("img")).toBeNull();
    const box = host.querySelector("span.kb-uploading")!;
    expect(box.textContent).toBe("Uploading <b>shot</b>.png…");
    expect(box.querySelector("b")).toBeNull();
    expect(box.className).toBe(`kb-uploading ${PROSE.uploading}`);
  });

  it("still takes no script for an address", () => {
    const host = dom('<img src="javascript:alert(1)" alt="a"><img src="data:text/html,x" alt="b">');
    expect(Array.from(host.querySelectorAll("img")).map((i) => i.getAttribute("src"))).toEqual([null, null]);
  });
});
