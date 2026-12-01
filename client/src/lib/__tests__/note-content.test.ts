// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, type App } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";

import NoteContent from "../../components/NoteContent.vue";

// The note view with footnotes in it: drawn a section at a time, folds and
// all, but numbered and listed as one note.

const NOTE = [
  "Lead, citing the second source[^two].",
  "",
  "## Open",
  "",
  "Citing the first[^one].",
  "",
  "## Folded <!-- collapsed -->",
  "",
  "Inside the fold[^one], and a third[^three].",
  "",
  "### Deeper",
  "",
  "Deeper still[^three].",
  "",
  "[^one]: One.",
  "[^two]: Two.",
  "[^three]: Three.",
].join("\n");

let app: App | null = null;

async function mount(content: string) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/:id?", component: { render: () => null } }] });
  await router.push("/");
  const root = document.createElement("div");
  document.body.append(root);
  app = createApp({ render: () => h(NoteContent, { id: "n1", content, updatedAt: "t", title: "T" }) }).use(router);
  app.mount(root);
  await nextTick();
  return root;
}

afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));

describe("a note's footnotes in the view", () => {
  it("are numbered across its sections, folded ones included, and listed after the last, outside every fold", async () => {
    const root = await mount(NOTE);
    const refs = Array.from(root.querySelectorAll("sup > a"), (a) => a.textContent);
    expect(refs).toEqual(["1", "2", "2", "3", "3"]);
    const list = root.querySelector("section")!;
    expect(list.closest(".kb-fold-block")).toBeNull();
    expect(list.parentElement!.nextElementSibling).toBeNull();
    expect(Array.from(list.querySelectorAll("ol > li"), (li) => li.textContent?.replace(/[↩︎\d]/g, "").trim())).toEqual([
      "Two.",
      "One.",
      "Three.",
    ]);
    // Every reference's link goes to an entry on the page, and back.
    for (const a of Array.from(root.querySelectorAll<HTMLAnchorElement>("sup > a"))) {
      const entry = document.getElementById(a.getAttribute("href")!.slice(1))!;
      expect(list.contains(entry)).toBe(true);
      const back = Array.from(entry.querySelectorAll("a")).map((b) => b.getAttribute("href"));
      expect(back).toContain(`#${a.id}`);
    }
  });

  it("open the folds a reference is in to take the reader back to it, without writing to the note", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const root = await mount(NOTE);
    const folded = root.querySelector<HTMLElement>('[data-fold="1"]')!;
    expect(folded.classList.contains("is-folded")).toBe(true);

    // The third footnote's second reference is in "Deeper", inside "Folded".
    const third = root.querySelectorAll("section ol > li")[2]!;
    const back = third.querySelectorAll<HTMLAnchorElement>("a[href^='#fnref']")[1]!;
    click(back);
    await vi.waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(folded.classList.contains("is-folded")).toBe(false);
    const ref = document.getElementById(back.getAttribute("href")!.slice(1))!;
    expect(scroll.mock.contexts.at(-1)).toBe(ref);
    expect(document.activeElement).toBe(ref);
    expect(fetch).not.toHaveBeenCalled();

    // And from a reference to its entry, whose way back takes the focus.
    click(root.querySelector("sup > a")!);
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("href")).toMatch(/^#fnref-/));
    vi.unstubAllGlobals();
  });
});
