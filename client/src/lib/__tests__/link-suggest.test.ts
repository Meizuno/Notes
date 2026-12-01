// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, ref, watch, type App } from "vue";

import {
  applyReplacement,
  escapeLinkText,
  findTrigger,
  linkMarkdown,
  linkReplacement,
  noteHeadings,
} from "../link-suggest";
import { fold, matchTitle, rankByTitle, titleRuns } from "../note-match";
import type { TreeNote } from "../types";

// `|` marks the caret in these cases.
function at(marked: string) {
  const caret = marked.indexOf("|");
  return { text: marked.replace("|", ""), caret };
}

describe("the `[[` trigger", () => {
  it("is the `[[` the caret is at the end of, with what is typed after it", () => {
    const { text, caret } = at("See [[even|");
    expect(findTrigger(text, caret)).toEqual({ start: 4, end: 10, query: "even", heading: null });
    expect(findTrigger(...(Object.values(at("[[|")) as [string, number]))).toMatchObject({ start: 0, query: "" });
  });

  it("goes on to a heading after a #", () => {
    const { text, caret } = at("x [[Event Sourcing#Why|");
    expect(findTrigger(text, caret)).toMatchObject({ query: "Event Sourcing", heading: "Why" });
    const empty = at("[[Event Sourcing#|");
    expect(findTrigger(empty.text, empty.caret)).toMatchObject({ heading: "" });
  });

  it("is not there once closed, on another line, or too long to be a title", () => {
    for (const marked of ["[[a]] b|", "[[a\nb|", "plain|", "[[a [b|", `[[${"x".repeat(81)}|`]) {
      const { text, caret } = at(marked);
      expect(findTrigger(text, caret), marked).toBeNull();
    }
  });

  it("is not there in code: a fenced block or a code span", () => {
    for (const marked of ["```\n[[a|", "~~~md\nx\n[[a|", "`[[a|", "``x [[a|"]) {
      const { text, caret } = at(marked);
      expect(findTrigger(text, caret), marked).toBeNull();
    }
    for (const marked of ["```\ncode\n```\n[[a|", "`code` [[a|"]) {
      const { text, caret } = at(marked);
      expect(findTrigger(text, caret), marked).not.toBeNull();
    }
  });
});

describe("matching a title as it is typed", () => {
  it("ranks the title's start, then a word's, then anything inside, then fuzzy", () => {
    const titles = ["Sound oracle", "Sourcing data", "Event Sourcing", "Outsourcing"];
    const ranked = rankByTitle(
      titles.map((title) => ({ title })),
      "sourc",
    ).map((r) => r.item.title);
    expect(ranked).toEqual(["Sourcing data", "Event Sourcing", "Outsourcing", "Sound oracle"]);
    expect(matchTitle("Sound oracle", "sourc")!.hits).toEqual([0, 1, 2, 7, 9]);
  });

  it("finds letters in order across words, the starts of words preferred", () => {
    const match = matchTitle("Event Sourcing", "evsrc")!;
    expect(match.hits).toEqual([0, 1, 6, 9, 10]);
    expect(matchTitle("Event Sourcing", "xyz")).toBeNull();
  });

  it("takes several words in any order", () => {
    expect(matchTitle("Event Sourcing in Rust", "rust event")!.hits).toEqual([0, 1, 2, 3, 4, 18, 19, 20, 21]);
  });

  it("is blind to case and accents", () => {
    expect(fold("Čeština")).toBe("cestina");
    expect(matchTitle("Čeština pro vývojáře", "cestina")!.hits).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(matchTitle("Нотатки", "нот")).not.toBeNull();
  });

  it("cuts a title into runs at its matched letters", () => {
    expect(titleRuns("Event", [0, 1])).toEqual([
      { text: "Ev", hit: true },
      { text: "ent", hit: false },
    ]);
  });

  it("keeps every item, in order, for an empty query", () => {
    expect(rankByTitle([{ title: "b" }, { title: "a" }], " ").map((r) => r.item.title)).toEqual(["b", "a"]);
  });
});

describe("the link a choice becomes", () => {
  it("is a standard Markdown link to the note, or to its heading", () => {
    expect(linkMarkdown({ title: "Event Sourcing", slug: "event-sourcing" })).toBe("[Event Sourcing](/event-sourcing)");
    expect(linkMarkdown({ title: "DDD", slug: "ddd" }, { text: "Why it works", anchor: "why-it-works", depth: 2 })).toBe(
      "[DDD › Why it works](/ddd#why-it-works)",
    );
  });

  it("says a title's brackets and marks as text", () => {
    expect(escapeLinkText("a [b] *c* _d_ `e` \\f <g>")).toBe("a \\[b\\] \\*c\\* \\_d\\_ \\`e\\` \\\\f \\<g>");
  });

  it("replaces the `[[…` and a `]]` typed ahead, and leaves the caret after it", () => {
    const { text, caret } = at("See [[eve|]] now");
    const trigger = findTrigger(text, caret)!;
    const r = linkReplacement(text, trigger, "[Event](/event)");
    expect(r).toEqual({ from: 4, to: 11, insert: "[Event](/event)", caret: 19 });
    const after = applyReplacement(text, r);
    expect(after).toBe("See [Event](/event) now");
    expect(after.slice(0, r.caret)).toBe("See [Event](/event)");
  });
});

describe("a note's headings", () => {
  it("come with the anchors the note renders them with", () => {
    const headings = noteHeadings("# Top\n\n## Why *it* works\n\n```\n## not one\n```\n\n## Why it works\n\n> ### Quoted");
    expect(headings).toEqual([
      { text: "Top", anchor: "top", depth: 1 },
      { text: "Why it works", anchor: "why-it-works", depth: 2 },
      { text: "Why it works", anchor: "why-it-works-1", depth: 2 },
      { text: "Quoted", anchor: "quoted", depth: 3 },
    ]);
  });
});

describe("useLinkSuggest in a textarea", () => {
  const TREE: TreeNote[] = [
    { id: "1", slug: "event-sourcing", title: "Event Sourcing", folder: "Patterns", created_at: "2026-01-01T00:00:00.000Z" },
    { id: "2", slug: "events", title: "Events", folder: null, created_at: "2026-01-02T00:00:00.000Z" },
    { id: "3", slug: "rust", title: "Rust", folder: "Languages", created_at: "2026-01-03T00:00:00.000Z" },
  ];
  let app: App;
  let host: HTMLElement;

  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/notes/tree") return new Response(JSON.stringify(TREE), { status: 200 });
        if (url === "/api/notes/event-sourcing") {
          return new Response(JSON.stringify({ content: "## Why\n\n## How it works" }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );
    window.matchMedia ??= ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    app?.unmount();
    host?.remove();
    vi.unstubAllGlobals();
  });

  async function mount() {
    const { useLinkSuggest } = await import("../../composables/useLinkSuggest");
    const { useVault } = await import("../../composables/useVault");
    await useVault().loadTree();
    const text = ref("");
    const state: { links?: ReturnType<typeof useLinkSuggest> } = {};
    const el = document.createElement("textarea");
    const Harness = defineComponent({
      setup() {
        const box = ref<HTMLElement | null>(null);
        state.links = useLinkSuggest({ editor: () => el, text, box });
        return () => h("div", { ref: box });
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    app = createApp(Harness);
    app.mount(host);
    host.append(el);
    // The textarea's v-model, both ways, as NoteForm's UTextarea has it.
    el.addEventListener("input", () => (text.value = el.value));
    watch(text, (value) => {
      if (el.value !== value) el.value = value;
    });
    await nextTick();
    await nextTick();
    return { el, text, links: state.links! };
  }

  async function type(el: HTMLTextAreaElement, value: string) {
    el.focus();
    el.value = value;
    el.setSelectionRange(value.length, value.length);
    el.dispatchEvent(new Event("input"));
    await nextTick();
  }

  const key = (el: HTMLTextAreaElement, k: string) => {
    const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e;
  };

  it("lists the notes after `[[`, narrows them, and writes the chosen one as a link", async () => {
    const { el, text, links } = await mount();
    await type(el, "Read [[ev");
    expect(links.open.value).toBe(true);
    expect(links.items.value.map((i) => i.label)).toEqual(["Events", "Event Sourcing"]);
    expect(links.items.value[1]!.folder).toBe("Patterns");
    expect(el.getAttribute("aria-activedescendant")).toBe(`${links.listId}-0`);

    expect(key(el, "ArrowDown").defaultPrevented).toBe(true);
    expect(links.active.value).toBe(1);
    expect(key(el, "Enter").defaultPrevented).toBe(true);
    await nextTick();
    await nextTick();

    // jsdom has no insertText: the fallback sets the text, and the caret
    // lands after the link all the same.
    expect(text.value).toBe("Read [Event Sourcing](/event-sourcing)");
    expect(el.selectionStart).toBe(text.value.length);
    expect(links.open.value).toBe(false);
  });

  it("lists a note's headings after `#`, and links to one by its anchor", async () => {
    const { el, text, links } = await mount();
    await type(el, "[[Event Sourcing#ho");
    await vi.waitFor(() => expect(links.items.value.map((i) => i.label)).toEqual(["How it works"]));
    key(el, "Tab");
    await nextTick();
    await nextTick();
    expect(text.value).toBe("[Event Sourcing › How it works](/event-sourcing#how-it-works)");
  });

  it("closes on Esc and stays closed for that `[[`; Enter then types a new line", async () => {
    const { el, links } = await mount();
    await type(el, "[[ru");
    expect(links.items.value.map((i) => i.label)).toEqual(["Rust"]);
    expect(key(el, "Escape").defaultPrevented).toBe(true);
    expect(links.open.value).toBe(false);
    await type(el, "[[rus");
    expect(links.open.value).toBe(false);
    expect(key(el, "Enter").defaultPrevented).toBe(false);
    await type(el, "[[rust]] and [[");
    expect(links.open.value).toBe(true);
  });
});
