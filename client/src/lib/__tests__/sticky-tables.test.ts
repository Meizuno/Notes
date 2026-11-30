// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createApp, defineComponent, h, nextTick, ref } from "vue";

import { useStickyTables } from "../../composables/useStickyTables";

// jsdom lays nothing out, so the widths a browser would measure are given.
function tableBox(boxWidth: number, tableWidth: number): string {
  return `<div class="prose-table-wrap" data-w="${boxWidth}"><table data-w="${tableWidth}"><tr><th>A</th></tr></table></div>`;
}

function sized(root: HTMLElement) {
  for (const el of root.querySelectorAll<HTMLElement>("[data-w]")) {
    const width = Number(el.dataset.w);
    Object.defineProperty(el, "clientWidth", { configurable: true, value: width });
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: width });
  }
}

describe("a long table's header row", () => {
  it("sticks to the page when the table fits, to its own box when it is wider", async () => {
    const host = document.createElement("div");
    const root = ref<HTMLElement | null>(null);
    const app = createApp(
      defineComponent({
        setup() {
          useStickyTables(root);
          return () => h("div", { ref: root });
        },
      }),
    );
    app.mount(host);
    await nextTick();

    root.value!.innerHTML = tableBox(600, 600) + tableBox(390, 720);
    sized(root.value!);
    // The observer sees the new tables as a re-render would add them.
    await new Promise((done) => setTimeout(done, 0));

    const [fits, wide] = root.value!.querySelectorAll(".prose-table-wrap");
    expect(fits!.classList.contains("fits")).toBe(true);
    expect(wide!.classList.contains("fits")).toBe(false);
    app.unmount();
  });
});
