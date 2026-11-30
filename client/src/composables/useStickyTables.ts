import { onBeforeUnmount, watch, type Ref } from "vue";

/**
 * Long tables keep their header row in sight while they are read.
 *
 * The row is `position: sticky` (main.css), which sticks to the nearest
 * scroll container. A table that fits the column needs none of its own, so
 * it is marked `fits` and its header sticks under the page's header as the
 * page scrolls. A table wider than the column has to scroll sideways, so its
 * box is a scroll container anyway: it scrolls both ways, at most most of a
 * screen tall, and its header sticks to the top of the box.
 *
 * Which is which is measured, and measured again as the column or the table
 * changes size — a phone in portrait, the editor's preview pane, a note
 * re-rendered.
 */
export function useStickyTables(root: Ref<HTMLElement | null>) {
  const seen = new WeakSet<HTMLElement>();
  const sizes =
    typeof ResizeObserver === "function"
      ? new ResizeObserver((entries) => {
          for (const entry of entries) {
            const box = (entry.target as HTMLElement).closest<HTMLElement>(".prose-table-wrap");
            if (box) measure(box);
          }
        })
      : null;

  function measure(box: HTMLElement) {
    const table = box.querySelector<HTMLElement>("table");
    if (!table) return;
    // Measured as it would lay out without a scroll box of its own: the grid
    // is 100% wide and overflows when its columns' least widths add up past
    // the box.
    const fits = table.scrollWidth <= box.clientWidth + 1;
    box.classList.toggle("fits", fits);
  }

  function scan(el: HTMLElement) {
    for (const box of el.querySelectorAll<HTMLElement>(".prose-table-wrap")) {
      measure(box);
      if (seen.has(box)) continue;
      seen.add(box);
      sizes?.observe(box);
      const table = box.querySelector("table");
      if (table) sizes?.observe(table);
    }
  }

  const changes =
    typeof MutationObserver === "function"
      ? new MutationObserver(() => {
          if (root.value) scan(root.value);
        })
      : null;

  watch(
    root,
    (el) => {
      changes?.disconnect();
      if (!el) return;
      scan(el);
      changes?.observe(el, { childList: true, subtree: true });
    },
    { immediate: true, flush: "post" },
  );

  onBeforeUnmount(() => {
    changes?.disconnect();
    sizes?.disconnect();
  });
}
