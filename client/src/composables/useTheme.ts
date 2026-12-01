import { ref } from "vue";

// Light or dark. The page follows the system's choice (index.html sets the
// `dark` class before the first paint) until somebody picks one — the quick
// switcher's "Switch to dark / light" — which is then kept in this browser's
// localStorage and read by the same script on the next visit. Storage may be
// refused: every access is guarded, and without it the choice lasts the visit.

const STORAGE_KEY = "notes:theme";

const root = () => (typeof document === "undefined" ? null : document.documentElement);
const dark = ref(root()?.classList.contains("dark") ?? false);

function apply(on: boolean): void {
  const html = root();
  if (!html) return;
  html.classList.toggle("dark", on);
  html.style.colorScheme = on ? "dark" : "light";
  dark.value = on;
}

// The system's preference changing reaches the page through index.html's
// listener (when nothing was picked); this keeps the label in step with it.
if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
  try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      dark.value = root()?.classList.contains("dark") ?? false;
    });
  } catch {
    // An old browser's MediaQueryList without addEventListener: no update.
  }
}

export function useTheme() {
  function setDark(on: boolean) {
    apply(on);
    try {
      localStorage.setItem(STORAGE_KEY, on ? "dark" : "light");
    } catch {
      // Kept for this visit only.
    }
  }
  return { dark, setDark, toggle: () => setDark(!dark.value) };
}
