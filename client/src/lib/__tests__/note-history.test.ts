import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";

import { useConfirm } from "../../composables/useConfirm";
import { authorOf, fieldChanges, useNoteHistory } from "../../composables/useNoteHistory";
import { formatMoment, formatRelative, setLocale } from "../i18n";
import type { Note, Revision, RevisionSummary } from "../types";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const NOTE: Note = {
  id: "n1",
  slug: "plan",
  title: "Plan",
  folder: "Work",
  description: null,
  content: "one\ntwo\nthree",
  visibility: "PRIVATE",
  is_shared: false,
  created_at: "2026-11-01T10:00:00.000Z",
  updated_at: "2026-11-30T10:00:00.000Z",
  language: "en",
  original_language: "en",
  languages: ["en"],
  tags: ["ddd"],
  status: null,
};

function row(id: number, over: Partial<RevisionSummary> = {}): RevisionSummary {
  return {
    id,
    language: "en",
    original: true,
    created_at: "2026-11-30T09:00:00.000Z",
    author: "Una",
    yours: false,
    via: "web",
    token: null,
    title: "Plan",
    size: 3,
    ...over,
  };
}

function revision(id: number, over: Partial<Revision> = {}): Revision {
  return {
    ...row(id),
    description: null,
    content: "one\n2\nthree",
    folder: "Work",
    tags: ["ddd"],
    status: null,
    visibility: "PRIVATE",
    is_shared: false,
    ...over,
  };
}

const urls = (mock: ReturnType<typeof vi.fn>) => mock.mock.calls.map((c) => String(c[0]));

describe("a note's history", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setLocale("en");
  });

  it("lists the version on the page, by its language", async () => {
    fetchMock.mockResolvedValueOnce(json(200, [row(2), row(1)]));
    const uk = { ...NOTE, language: "uk" as const };
    const { state, revisions, load } = useNoteHistory("plan", () => uk);
    await load();
    expect(urls(fetchMock)).toEqual(["/api/notes/plan/revisions?lang=uk"]);
    expect(state.value).toBe("ready");
    expect(revisions.value.map((r) => r.id)).toEqual([2, 1]);
  });

  it("keeps only the latest list, whichever answer comes first", async () => {
    let answerFirst!: (r: Response) => void;
    fetchMock
      .mockReturnValueOnce(new Promise<Response>((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(json(200, [row(9)]));
    const { revisions, load } = useNoteHistory("plan", () => NOTE);
    const first = load("en");
    await load("en");
    answerFirst(json(200, [row(1)]));
    await first;
    expect(revisions.value.map((r) => r.id)).toEqual([9]);
  });

  it("is not allowed, rather than broken, for a note one may not edit", async () => {
    fetchMock.mockResolvedValueOnce(json(404, { code: "not_found", message: "Note plan not found" }));
    const { state, load } = useNoteHistory("plan", () => NOTE);
    await load("en");
    expect(state.value).toBe("forbidden");
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await load("en");
    expect(state.value).toBe("failed");
  });

  it("compares the one picked with the note as it is now, and reads it once", async () => {
    fetchMock.mockResolvedValueOnce(json(200, revision(4)));
    const current = ref<Note>(NOTE);
    const { selected, rows, fields, select } = useNoteHistory("plan", () => current.value);
    await select(4);
    await select(null);
    await select(4);
    expect(urls(fetchMock)).toEqual(["/api/notes/plan/revisions/4"]);
    expect(selected.value?.id).toBe(4);
    expect(rows.value.map((r) => (r.kind === "gap" ? "gap" : `${r.kind}:${r.text}`))).toEqual([
      "same:one",
      "del:2",
      "add:two",
      "same:three",
    ]);
    expect(fields.value).toEqual([]);
    // The page's note changes — after a save, say — and the comparison with it.
    current.value = { ...NOTE, content: "one\n2\nthree" };
    await nextTick();
    expect(rows.value).toEqual([]);
  });

  it("drops a revision that arrives after another was picked", async () => {
    let answerFirst!: (r: Response) => void;
    fetchMock
      .mockReturnValueOnce(new Promise<Response>((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(json(200, revision(2)));
    const { selected, select } = useNoteHistory("plan", () => NOTE);
    const first = select(1);
    await select(2);
    answerFirst(json(200, revision(1)));
    await first;
    expect(selected.value?.id).toBe(2);
  });

  it("restores only once confirmed, then lists the history again", async () => {
    const restored = { ...NOTE, content: "one\n2\nthree" };
    fetchMock
      .mockResolvedValueOnce(json(200, revision(4)))
      .mockResolvedValueOnce(json(200, restored))
      .mockResolvedValueOnce(json(200, [row(5), row(4)]));
    const { _settle, _state } = useConfirm();
    const { select, restore, revisions, selectedId } = useNoteHistory("plan", () => NOTE);
    await select(4);

    const declined = restore();
    expect(_state.opts?.title).toBe("Restore this version?");
    expect(_state.opts?.description).toContain(formatMoment("2026-11-30T09:00:00.000Z"));
    _settle(false);
    expect(await declined).toBeUndefined();
    expect(urls(fetchMock)).toHaveLength(1);

    const accepted = restore();
    _settle(true);
    expect(await accepted).toEqual(restored);
    const calls = fetchMock.mock.calls.slice(1);
    expect(calls.map((c) => String(c[0]))).toEqual([
      "/api/notes/plan/revisions/4/restore",
      "/api/notes/plan/revisions?lang=en",
    ]);
    expect(calls[0]![1]).toMatchObject({ method: "POST" });
    expect(revisions.value.map((r) => r.id)).toEqual([5, 4]);
    expect(selectedId.value).toBeNull();
  });
});

describe("what the history says about a change", () => {
  afterEach(() => setLocale("en"));

  it("says who made it", () => {
    expect(authorOf(row(1, { yours: true }))).toBe("you");
    expect(authorOf(row(1))).toBe("Una");
    expect(authorOf(row(1, { author: null }))).toBe("Someone");
    setLocale("uk");
    expect(authorOf(row(1, { yours: true }))).toBe("ви");
  });

  it("lists the note's own fields that differ, and that visibility is not brought back", () => {
    const then = revision(1, {
      title: "Old plan",
      folder: null,
      tags: ["ddd", "cqrs"],
      status: "draft",
      visibility: "PUBLIC",
    });
    expect(fieldChanges(then, NOTE)).toEqual([
      { field: "title", then: "Old plan", now: "Plan", restored: true },
      { field: "folder", then: "none", now: "Work", restored: true },
      { field: "tags", then: "#ddd #cqrs", now: "#ddd", restored: true },
      { field: "status", then: "Draft", now: "none", restored: true },
      { field: "visibility", then: "Public", now: "Private", restored: false },
    ]);
  });

  it("only the title and description of a translation", () => {
    const then = revision(1, { original: false, language: "uk", title: "План", folder: null, tags: null, visibility: null });
    expect(fieldChanges(then, { ...NOTE, language: "uk", title: "Новий план" }).map((c) => c.field)).toEqual(["title"]);
  });
});

describe("how long ago", () => {
  afterEach(() => setLocale("en"));
  const now = Date.parse("2026-12-01T12:00:00.000Z");

  it("in the largest unit that fits, in the reader's language", () => {
    expect(formatRelative("2026-12-01T11:59:40.000Z", now)).toBe("now");
    expect(formatRelative("2026-12-01T11:55:00.000Z", now)).toBe("5 minutes ago");
    expect(formatRelative("2026-12-01T09:00:00.000Z", now)).toBe("3 hours ago");
    expect(formatRelative("2026-11-30T12:00:00.000Z", now)).toBe("yesterday");
    setLocale("uk");
    expect(formatRelative("2026-12-01T11:55:00.000Z", now)).toBe("5 хвилин тому");
    setLocale("cs");
    expect(formatRelative("2026-11-29T12:00:00.000Z", now)).toBe("předevčírem");
  });
});
