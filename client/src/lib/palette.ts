import { ref } from "vue";

// The app's colours, for everybody — signed in or reading a public note —
// and remembered per browser. Three palettes, each a set of CSS custom
// properties under `html[data-palette=…]` in assets/main.css:
//
//   classic — the app as it first was: white cards on a violet wash, slate
//             greys, a saturated violet, bright charts and GitHub's code;
//   calm    — the default: warm paper, stone greys, the violet muted, links
//             leaning towards the text, grey chips, Rosé Pine code;
//   quiet   — calm with nearly every colour taken out: a dusty violet, links
//             in the text's colour, outlined tags, Min's code themes, charts
//             in shades of one hue.
//
// index.html sets the attribute before first paint, from the same storage
// key, so a page never flashes in the wrong colours; this module keeps it
// current afterwards. Only CSS reads the palette — nothing is re-rendered.

export const PALETTES = ["classic", "calm", "quiet"] as const;
export type Palette = (typeof PALETTES)[number];
export const DEFAULT_PALETTE: Palette = "calm";

/** The localStorage key — index.html's inline script reads the same one. */
export const PALETTE_KEY = "notes-palette";

// What a phone's browser paints around the page: each palette's backdrop,
// for light and dark (the classic one was the brand violet in both).
const THEME_COLOR: Record<Palette, [string, string]> = {
  classic: ["#8b5cf6", "#8b5cf6"],
  calm: ["#efece6", "#161514"],
  quiet: ["#efece6", "#161514"],
};

export const isPalette = (value: unknown): value is Palette => PALETTES.includes(value as Palette);

function initial(): Palette {
  if (typeof document === "undefined") return DEFAULT_PALETTE;
  const set = document.documentElement.dataset.palette;
  return isPalette(set) ? set : DEFAULT_PALETTE;
}

const palette = ref<Palette>(initial());

export function currentPalette(): Palette {
  return palette.value;
}

function paint(value: Palette): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.palette = value;
  const [light, dark] = THEME_COLOR[value];
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = (meta.getAttribute("media") ?? "").includes("dark") ? dark : light;
  }
}

export function setPalette(value: Palette): void {
  palette.value = value;
  paint(value);
  try {
    localStorage.setItem(PALETTE_KEY, value);
  } catch {
    // Storage refused (a private window, blocked site data): the choice
    // still holds for this page, and the next visit starts from the default.
  }
}

/** On boot: the attribute index.html set (or the default), with the browser bar to match. */
export function initPalette(): void {
  paint(palette.value);
}
