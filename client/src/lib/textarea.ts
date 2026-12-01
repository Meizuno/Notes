// Two things a textarea does not tell: where on screen its caret is, and how
// to change its text so that Ctrl+Z undoes the change like any typing.

/**
 * The styles that decide where text wraps and lines fall. A hidden copy of
 * the textarea with these is how its lines are measured (useScrollSync) and
 * its caret found (caretPosition).
 */
export const TEXT_LAYOUT = [
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "fontVariant",
  "letterSpacing",
  "wordSpacing",
  "lineHeight",
  "textTransform",
  "textIndent",
  "tabSize",
  "wordBreak",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
] as const;

/** Style `mirror` as an off-screen copy of `el`'s text box. */
export function mirrorStyle(mirror: HTMLElement, el: HTMLTextAreaElement): CSSStyleDeclaration {
  const style = getComputedStyle(el);
  const m = mirror.style;
  for (const prop of TEXT_LAYOUT) m[prop] = style[prop];
  m.position = "absolute";
  m.visibility = "hidden";
  m.pointerEvents = "none";
  m.top = "0";
  m.left = "-99999px";
  m.boxSizing = "content-box";
  m.border = "0";
  m.whiteSpace = "pre-wrap";
  m.overflowWrap = "break-word";
  const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  m.width = `${Math.max(0, el.clientWidth - padX)}px`;
  return style;
}

/** Where the caret at `index` is drawn, from the textarea's top left corner
 *  as it is scrolled now, and how tall its line is. */
export interface CaretPosition {
  top: number;
  left: number;
  height: number;
}

/**
 * The mirror-div technique: the text up to the caret in a hidden copy of
 * the textarea, wrapped as it wraps, and a marker where the caret is.
 */
export function caretPosition(el: HTMLTextAreaElement, index: number): CaretPosition {
  const mirror = document.createElement("div");
  const style = mirrorStyle(mirror, el);
  mirror.textContent = el.value.slice(0, index);
  const marker = document.createElement("span");
  // Zero-width: it sits where the caret is, on the caret's line.
  marker.textContent = "\u200b";
  mirror.append(marker);
  document.body.append(mirror);
  const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 16) * 1.5;
  const position = {
    top: el.clientTop + marker.offsetTop - el.scrollTop,
    left: el.clientLeft + marker.offsetLeft - el.scrollLeft,
    height: lineHeight,
  };
  mirror.remove();
  return position;
}

/**
 * Replace el.value[from, to) with `text` as if it were typed: insertText
 * where the browser has it, so the change is one step of the textarea's own
 * undo — what the toolbar does too (NoteForm's apply). False when it could
 * not: the caller then sets the whole value itself, and that step is not
 * undoable.
 */
export function typeInto(el: HTMLTextAreaElement, from: number, to: number, text: string): boolean {
  const expected = el.value.slice(0, from) + text + el.value.slice(to);
  el.focus();
  el.setSelectionRange(from, to);
  try {
    return document.execCommand("insertText", false, text) && el.value === expected;
  } catch {
    return false;
  }
}
