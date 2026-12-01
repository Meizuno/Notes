import { describe, expect, it } from "vitest";

import { applyMarkdown, type MarkdownAction } from "../markdown-edit";

// `|` marks the selection in these cases: "a|b|c" selects "b"; "a||b" is a
// cursor between a and b.
function run(marked: string, action: MarkdownAction): string {
  const start = marked.indexOf("|");
  const end = marked.indexOf("|", start + 1) - 1;
  const text = marked.replace(/\|/g, "");
  const out = applyMarkdown(text, start, end, action);
  return `${out.text.slice(0, out.start)}|${out.text.slice(out.start, out.end)}|${out.text.slice(out.end)}`;
}

describe("the editor's markdown actions", () => {
  it("wraps a selection, and unwraps it again", () => {
    expect(run("say |hi| now", "bold")).toBe("say **|hi|** now");
    expect(run("say **|hi|** now", "bold")).toBe("say |hi| now");
    expect(run("say |**hi**| now", "bold")).toBe("say |hi| now");
    expect(run("a |b| c", "italic")).toBe("a _|b|_ c");
    expect(run("a |b| c", "strike")).toBe("a ~~|b|~~ c");
    expect(run("a |b| c", "code")).toBe("a `|b|` c");
  });

  it("puts a placeholder between the marks when nothing is selected, selected", () => {
    expect(run("x ||", "bold")).toBe("x **|bold text|**");
  });

  it("makes a link: the label selected, or the address left to type", () => {
    expect(run("see |docs|.", "link")).toBe("see [docs](|url|).");
    expect(run("||", "link")).toBe("[|link text|](url)");
    expect(run("|https://example.com|", "link")).toBe("[|link text|](https://example.com)");
  });

  it("fences a selection as a code block on lines of its own", () => {
    expect(run("before |x = 1| after", "codeblock")).toBe("before \n```\n|x = 1|\n```\n after");
    expect(run("||", "codeblock")).toBe("```\n|code|\n```");
  });

  it("starts a chart from a sample, or from the selected CSV, with its title selected", () => {
    expect(run("||", "chart")).toBe(
      "```chart\ntype: bar\ntitle: |Chart title|\nMonth, Series A, Series B\nJan, 3, 5\nFeb, 4, 2\nMar, 6, 4\n```",
    );
    expect(run("Costs:\n|Item, EUR\nRent, 900\n|After", "chart")).toBe(
      "Costs:\n```chart\ntype: bar\ntitle: |Chart title|\nItem, EUR\nRent, 900\n```\nAfter",
    );
  });

  it("starts a diagram from a sample flowchart, its statements selected to be typed over", () => {
    expect(run("||", "diagram")).toBe(
      "```mermaid\nflowchart LR\n|  A[Idea] --> B{Worth it?}\n  B -->|yes| C[Write it]\n  B -->|no| D[Let it go]|\n```",
    );
  });

  it("makes a diagram of selected statements, or of a whole selected diagram as it is", () => {
    expect(run("See:\n|A --> B\n|After", "diagram")).toBe("See:\n```mermaid\nflowchart LR\n|A --> B|\n```\nAfter");
    expect(run("|sequenceDiagram\nA->>B: hi|", "diagram")).toBe("```mermaid\n|sequenceDiagram\nA->>B: hi|\n```");
  });

  it("toggles a heading on the line the cursor is on", () => {
    expect(run("one\ntw||o\nthree", "heading")).toBe("one\n|## two|\nthree");
    expect(run("|## two|", "heading")).toBe("|two|");
    expect(run("|# two|", "heading")).toBe("|two|");
  });

  it("bullets, numbers and checks every selected line, and takes them off again", () => {
    expect(run("|a\nb|", "bullet")).toBe("|- a\n- b|");
    expect(run("|- a\n- b|", "bullet")).toBe("|a\nb|");
    expect(run("|a\nb\nc|", "numbered")).toBe("|1. a\n2. b\n3. c|");
    expect(run("|a\nb|", "task")).toBe("|- [ ] a\n- [ ] b|");
    expect(run("|> a\n> b|", "quote")).toBe("|a\nb|");
    expect(run("|a\nb|", "quote")).toBe("|> a\n> b|");
  });

  it("switches one kind of list to another rather than stacking markers", () => {
    expect(run("|- a\n- b|", "numbered")).toBe("|1. a\n2. b|");
    expect(run("|  - a|", "task")).toBe("|  - [ ] a|");
    expect(run("|- [ ] a|", "bullet")).toBe("|- a|");
  });

  it("leaves blank lines inside a selection blank", () => {
    expect(run("|a\n\nb|", "bullet")).toBe("|- a\n\n- b|");
  });

  it("puts the cursor after a marker added to an empty line", () => {
    expect(run("a\n||", "bullet")).toBe("a\n- ||");
  });
});

describe("the footnote, callout and formula buttons", () => {
  it("put a footnote's reference at the caret and its numbered definition at the end, to be typed", () => {
    expect(run("A claim|| here.", "footnote")).toBe("A claim[^1] here.\n\n[^1]: |Source|\n");
    expect(run("|One|.\n", "footnote")).toBe("One[^1].\n\n[^1]: |Source|\n");
    // The next number, straight under the definitions already at the end.
    expect(run("A[^1] and b||.\n\n[^1]: First.\n    Goes on.\n\n", "footnote")).toBe(
      "A[^1] and b[^2].\n\n[^1]: First.\n    Goes on.\n[^2]: |Source|\n",
    );
    expect(run("||", "footnote")).toBe("[^1]\n\n[^1]: |Source|\n");
  });

  it("quote the selected lines under a NOTE marker, the type selected — or start one from a sample", () => {
    expect(run("Intro.\n|First\n\nsecond|\nNext.", "callout")).toBe(
      "Intro.\n> [!|NOTE|]\n> First\n>\n> second\n\nNext.",
    );
    expect(run("Text||", "callout")).toBe("Text\n\n> [!NOTE]\n> |Worth knowing.|");
    expect(run("a\n\n||\n\nb", "callout")).toBe("a\n\n> [!NOTE]\n> |Worth knowing.|\n\nb");
  });

  it("put a formula inline among words, and on lines of its own where it stands alone", () => {
    expect(run("Energy: || here", "math")).toBe("Energy: $|E = mc^2|$ here");
    expect(run("so |x^2| is", "math")).toBe("so $|x^2|$ is");
    expect(run("so $|x^2|$ is", "math")).toBe("so |x^2| is");
    expect(run("a\n||\nb", "math")).toBe("a\n$$\n|E = mc^2|\n$$\nb");
    expect(run("|a = b\nc = d|", "math")).toBe("$$\n|a = b\nc = d|\n$$");
  });
});
