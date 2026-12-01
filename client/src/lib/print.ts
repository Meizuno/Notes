// What the print stylesheet (main.css, `@media print`) cannot do alone: put
// the page in its light colours — the dark theme is a class on <html>, and
// every `dark:` style follows it — and open a note's <details>, for as long as
// the browser prints. The stylesheet also does what it can without this,
// for a print that announces nothing (a headless browser's PDF).

/** Listen for printing for the life of the app; returns the unhook. */
export function installPrintSetup(): () => void {
  let restore: (() => void) | null = null;

  const before = () => {
    restore?.();
    const html = document.documentElement;
    const wasDark = html.classList.contains("dark");
    const scheme = html.style.colorScheme;
    // A note's own <details>; not a chart's or a diagram's data, which
    // repeats the picture above it.
    const closed = Array.from(document.querySelectorAll<HTMLDetailsElement>("details:not([open])")).filter(
      (details) => !details.closest("figure"),
    );
    html.classList.remove("dark");
    html.style.colorScheme = "light";
    for (const details of closed) details.open = true;
    restore = () => {
      html.classList.toggle("dark", wasDark);
      html.style.colorScheme = scheme;
      for (const details of closed) details.open = false;
    };
  };
  const after = () => {
    restore?.();
    restore = null;
  };

  window.addEventListener("beforeprint", before);
  window.addEventListener("afterprint", after);
  return () => {
    window.removeEventListener("beforeprint", before);
    window.removeEventListener("afterprint", after);
  };
}
