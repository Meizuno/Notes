// A note's colour in the graphs: the hue of its top-level folder, so each
// tree of the vault reads as one in the home graph and a note keeps that
// colour in its own small graph. Root-level notes (no folder) are the
// neutral. The colours are the theme's — `--kb-graph-*` in main.css, drawn
// from the charts' series — so a palette or the dark mode restyles both
// graphs with the rest of the page.

const HUES = 8;

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** The first segment of a folder path; "" at the root. */
export function topFolderOf(path: string | null | undefined): string {
  return (path ?? "").split("/").filter(Boolean)[0] ?? "";
}

/** The colour of everything under a top-level folder, as a CSS value. */
export function folderColor(top: string): string {
  return top ? `var(--kb-graph-${(hashStr(top) % HUES) + 1})` : "var(--kb-graph-root)";
}
