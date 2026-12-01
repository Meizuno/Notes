// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { paletteGroups, recentNotes, type PaletteAction, type PaletteInput } from "../command-palette";
import type { NoteListItem, TreeNote } from "../types";

// The quick switcher's commands: what it lists for a query, in which groups
// and order, and what choosing a row does.

const note = (id: string, title: string, folder: string | null = null): TreeNote => ({
  id,
  slug: title.toLowerCase().replace(/\s+/g, "-"),
  title,
  folder,
  created_at: "2026-01-01T00:00:00.000Z",
});

const NOTES = [
  note("0b7e3c1e-8c54-4a4e-9a51-3d2f7c0f1a11", "Event Sourcing", "Patterns"),
  note("n2", "Events"),
  note("n3", "Rust", "Languages"),
  note("n4", "Eventual consistency", "Patterns"),
];

const hit = (id: string, title: string, snippet: string | null = null): NoteListItem => ({
  id,
  title,
  folder: null,
  updated_at: "2026-01-01T00:00:00.000Z",
  snippet,
  tags: [],
  status: null,
});

const WORDS = { recent: "Recent", notes: "Notes", content: "In the text", actions: "Actions", searching: "Searching…" };

const ACTIONS: PaletteAction[] = [
  { id: "new", label: "New note", icon: "i-lucide-plus", onSelect: vi.fn() },
  { id: "theme", label: "Switch to the dark theme", icon: "i-lucide-moon", keywords: ["Theme"] },
  {
    id: "language",
    label: "Language",
    icon: "i-locale-en",
    children: [
      { id: "language-en", label: "English", icon: "i-locale-en", active: true },
      { id: "language-cs", label: "Čeština", icon: "i-locale-cs" },
    ],
  },
];

function groups(over: Partial<PaletteInput> = {}) {
  return paletteGroups({
    query: "",
    notes: NOTES,
    recent: [],
    found: [],
    searching: false,
    actions: ACTIONS,
    open: vi.fn(),
    words: WORDS,
    icons: { note: "i-lucide-file-text", recent: "i-lucide-history", text: "i-lucide-text-search" },
    ...over,
  });
}

const labels = (g: ReturnType<typeof groups>, id: string) => g.find((x) => x.id === id)?.items?.map((i) => i.label);

describe("the notes opened lately", () => {
  it("are the vault's notes by slug or id, each once, newest first; gone ones drop out", () => {
    const keys = ["rust", "0B7E3C1E-8C54-4A4E-9A51-3D2F7C0F1A11", "event-sourcing", "deleted-note"];
    expect(recentNotes(NOTES, keys).map((n) => n.title)).toEqual(["Rust", "Event Sourcing"]);
  });
});

describe("the palette's groups", () => {
  it("with nothing typed: the notes opened lately, then every action", () => {
    const g = groups({ recent: ["events", "rust"] });
    expect(g.map((x) => [x.id, x.label])).toEqual([
      ["notes", "Recent"],
      ["actions", "Actions"],
    ]);
    expect(labels(g, "notes")).toEqual(["Events", "Rust"]);
    expect(g[0]!.items![0]!.icon).toBe("i-lucide-history");
    expect(labels(g, "actions")).toEqual(["New note", "Switch to the dark theme", "Language"]);
    // The palette filters nothing itself: every group is filtered here.
    expect(g.every((x) => x.ignoreFilter)).toBe(true);
  });

  it("matches titles, the ones opened lately first, the folder beside each", () => {
    const g = groups({ query: "event", recent: ["eventual-consistency"] });
    expect(labels(g, "notes")).toEqual(["Eventual consistency", "Events", "Event Sourcing"]);
    const first = g.find((x) => x.id === "notes")!.items![0]!;
    expect(first.suffix).toBe("Patterns");
    expect(first.hits).toEqual([0, 1, 2, 3, 4]);
    expect(g.find((x) => x.id === "notes")!.slot).toBe("note");
  });

  it("adds the notes found by their text, without those already found by title", () => {
    const g = groups({
      query: "event",
      found: [hit("n2", "Events"), hit("n3", "Rust", "…an **event** loop…")],
    });
    expect(labels(g, "content")).toEqual(["Rust"]);
    const rust = g.find((x) => x.id === "content")!.items![0]!;
    expect(rust.description).toBe("…an event loop…");
  });

  it("says it is still searching the text while the answer is on its way", () => {
    const g = groups({ query: "zzz", searching: true });
    expect(g.map((x) => x.id)).toEqual(["content"]);
    expect(g[0]!.items![0]).toMatchObject({ label: "Searching…", loading: true, disabled: true });
  });

  it("finds an action by its words, and a language by its own name", () => {
    expect(labels(groups({ query: "theme" }), "actions")).toEqual(["Switch to the dark theme"]);
    expect(labels(groups({ query: "cestina" }), "actions")).toEqual(["Language: Čeština"]);
    const language = groups({ query: "lang" }).find((x) => x.id === "actions")!.items![0]!;
    expect(language.children?.map((c) => [c.label, c.active])).toEqual([
      ["English", true],
      ["Čeština", undefined],
    ]);
  });

  it("opens the chosen note by its slug, also one found by its text", () => {
    const open = vi.fn();
    const g = groups({ query: "rust", open, found: [hit("n9", "Elsewhere")] });
    g.find((x) => x.id === "notes")!.items![0]!.onSelect!(new Event("select"));
    g.find((x) => x.id === "content")!.items![0]!.onSelect!(new Event("select"));
    expect(open.mock.calls.map((c) => c[0].slug)).toEqual(["rust", "n9"]);
  });
});

describe("the list of notes opened lately", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    localStorage.clear();
  });

  it("is kept in localStorage, newest first, each once", async () => {
    const { rememberNote, useRecentNotes } = await import("../../composables/useRecentNotes");
    rememberNote("a");
    rememberNote("b");
    rememberNote("a");
    expect(useRecentNotes().recent.value).toEqual(["a", "b"]);
    expect(JSON.parse(localStorage.getItem("notes:recent")!)).toEqual(["a", "b"]);
  });

  it("works for the visit when the browser refuses storage", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    const { rememberNote, useRecentNotes } = await import("../../composables/useRecentNotes");
    expect(useRecentNotes().recent.value).toEqual([]);
    rememberNote("a");
    expect(useRecentNotes().recent.value).toEqual(["a"]);
  });
});
