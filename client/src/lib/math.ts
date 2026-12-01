import katex from "katex";

// A formula, drawn: KaTeX turns the TeX into MathML, which the browser lays
// out itself (MathML Core) — no KaTeX stylesheet, no fonts of its own, no
// inline styles. lib/markdown.ts loads this module only for a note that has
// math (useMath): KaTeX is a chunk of its own.
//
// The MathML passes through the sanitizer like the rest of the note, and
// DOMPurify keeps MathML as it keeps SVG. Two of KaTeX's elements it would
// not keep are taken out here first: <semantics>, which only wraps the
// formula, and <annotation>, which holds the TeX again — DOMPurify would
// drop the element and leave its text, the source, inside the formula.

/** A formula drawn, or why it could not be. */
export type MathResult = { html: string } | { error: string };

const OPTIONS = {
  output: "mathml",
  throwOnError: true,
  // Unicode letters in math mode and the like are fine to draw; KaTeX would
  // only warn in the console about them.
  strict: "ignore",
  // \href, \url, \includegraphics, \htmlClass…: drawn as their source, red.
  trust: false,
  // A \rule or a \kern cannot be made wider than a few screens.
  maxSize: 50,
  maxExpand: 1000,
} as const;

/** `tex` as MathML — a block of its own when `display` — or KaTeX's reason it cannot be drawn. */
export function drawMath(tex: string, display: boolean): MathResult {
  let html: string;
  try {
    html = katex.renderToString(tex, { ...OPTIONS, displayMode: display });
  } catch (error) {
    const reason = error instanceof katex.ParseError ? error.rawMessage : error instanceof Error ? error.message : "";
    return { error: reason };
  }
  const template = document.createElement("template");
  template.innerHTML = html;
  const math = template.content.querySelector("math");
  if (!math) return { error: "" };
  const semantics = Array.from(math.children).find((el) => el.localName === "semantics");
  if (semantics) {
    for (const el of Array.from(semantics.children)) if (el.localName.startsWith("annotation")) el.remove();
    semantics.replaceWith(...Array.from(semantics.childNodes));
  }
  return { html: math.outerHTML };
}
